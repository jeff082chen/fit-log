"""One disposable nutrition session. No chat store, memory writes or ledger mutations."""

import sys, json, os, logging
from pathlib import Path
import food, tfda


def require_direct(p):
    from agent.anthropic_credentials import anthropic_route_is_oauth
    from hermes_cli.config import get_env_value

    key, url = p.get("api_key"), p.get("base_url") or ""
    if not (
        p.get("provider") == "anthropic"
        and p.get("source") == "env:ANTHROPIC_API_KEY"
        and url.rstrip("/")
        in ("https://api.anthropic.com", "https://api.anthropic.com/v1")
        and key
        and key == get_env_value("ANTHROPIC_API_KEY")
        and not anthropic_route_is_oauth(url, key, provider="anthropic")
    ):
        raise RuntimeError("Direct Anthropic API key required")


def usage(a, profile):
    from datetime import datetime, timezone

    row = dict(
        timestamp=datetime.now(timezone.utc).isoformat(),
        source="fit-log",
        model=a.model,
        provider=a.provider,
        auth="api_key",
    )
    for field in (
        "input_tokens",
        "output_tokens",
        "cache_read_tokens",
        "cache_write_tokens",
        "estimated_cost_usd",
        "cost_status",
    ):
        row[field] = getattr(a, "session_" + field, None)
    if (
        row["cost_status"] in (None, "unknown", "unavailable")
        and not row["estimated_cost_usd"]
    ):
        row["estimated_cost_usd"] = None
    fd = os.open(
        profile / "fit-usage.jsonl",
        os.O_APPEND | os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW,
        0o600,
    )
    with os.fdopen(fd, "a") as stream:
        stream.write(json.dumps(row) + "\n")


def run(data, profile):
    logging.disable(logging.CRITICAL)
    from hermes_cli.config import load_env, load_config

    load_env()
    from hermes_constants import resolve_reasoning_config

    settings = load_config()
    cfg = settings["model"]
    from hermes_cli.runtime_provider import resolve_runtime_provider

    p = resolve_runtime_provider(requested=cfg["provider"], target_model=cfg["default"])
    require_direct(p)
    if data.get("probe"):
        return {"ready": True}
    uid = data.pop("_verified_account")
    if not uid:
        raise ValueError("missing scope")
    with food.scope(uid):
        personal = food.run("SELECT user_id FROM public.settings") == uid
    if not personal:
        raise ValueError("missing settings")
    primary = food.run("SELECT user_id FROM public.settings") == uid
    from tools.registry import registry
    import run_agent

    selected = data.get("targets") or []
    reads = {row["id"]: row for row in selected}

    def ledger(args, **kw):
        if selected:
            return json.dumps(
                {"logs": selected, "scope": "僅勾選項目，非全日"}, ensure_ascii=False
            )
        try:
            with food.scope(uid):
                result = food.request("read", args["day"], args.get("end") or "")
            reads.update({r["id"]: r for r in result["logs"]})
            return json.dumps(result, ensure_ascii=False)
        except Exception:
            return '{"error":"日期無效、超過31天或無法查詢"}'

    def composition(args, **kw):
        return json.dumps(tfda.lookup(args["ingredient"]), ensure_ascii=False)

    def public_search(args, **kw):
        import re
        from tools.web_tools import web_search_tool

        item = args["product"].strip()
        if not re.fullmatch(r"[一-鿿a-zA-Z0-9 ]{2,40}", item) or re.search(
            r"\d{5}", item
        ):
            return "僅支援公開商品名稱"
        return web_search_tool(item + " 官方 營養標示", limit=4)

    for name, desc, params, handler in [
        (
            "public_food_search",
            "僅以公開商品名稱搜尋官方營養標示，不含個人資訊或紀錄",
            ["product"],
            public_search,
        ),
        (
            "meal_read",
            "本人紀錄，含首尾日，最多31天，YYYY-MM-DD",
            ["day", "end"],
            ledger,
        ),
        (
            "ingredient_lookup",
            "食藥署食材營養每100克，中文食材名",
            ["ingredient"],
            composition,
        ),
    ]:
        registry.register(
            name,
            "fitweb",
            {
                "name": name,
                "description": desc,
                "parameters": {
                    "type": "object",
                    "properties": {k: {"type": "string"} for k in params},
                    "required": params[:1],
                },
            },
            handler,
        )
    skill = (profile / "skills/fit-log-food/SKILL.md").read_text()
    prefs = profile / "memories/USER.md"
    instructions = (
        skill
        + "\n"
        + (prefs.read_text() if primary and prefs.exists() else "")
        + "\n"
        + Path(__file__).with_name("web-rules.md").read_text()
    )
    a = run_agent.AIAgent(
        **{k: p.get(k) for k in ("api_key", "base_url", "provider", "api_mode")},
        model=cfg["default"],
        reasoning_config=resolve_reasoning_config(settings, cfg["default"]),
        enabled_toolsets=["fitweb"],
        quiet_mode=True,
        skip_context_files=True,
        skip_memory=True,
        skip_background_review=True,
        platform="tool",
        max_iterations=30,
        run_budget_seconds=300,
        save_trajectories=False,
        session_db=None,
    )
    if not set(a.valid_tool_names) <= set(
        (
            "meal_read",
            "ingredient_lookup",
            "public_food_search",
            "tool_search",
            "tool_describe",
            "tool_call",
        )
    ):
        raise RuntimeError("unexpected tools")
    images = data.pop("images", [])
    content = [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}] + [
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + im}}
        for im in images
    ]
    if (
        a._is_anthropic_oauth
        or a._anthropic_api_key != p["api_key"]
        or a.provider != "anthropic"
    ):
        raise RuntimeError("Unexpected provider credentials")
    try:
        r = a.run_conversation(
            content if images else content[0]["text"],
            system_message=instructions,
            conversation_history=[],
        )
    finally:
        usage(a, profile)
    raw = (
        (r.get("final_response") or "")
        .strip()
        .removeprefix("```json")
        .removeprefix("```")
        .removesuffix("```")
        .strip()
    )
    plan = json.loads(raw)
    if plan.get("action") == "batch_edit":
        return {
            "plan": plan,
            "originals": [reads.get(e["record_id"]) for e in plan["edits"]],
        }
    return {"plan": plan, "original": reads.get(plan.get("record_id"))}


if __name__ == "__main__":
    profile = Path(os.environ["HERMES_HOME"])
    print(
        "FITRESULT:"
        + json.dumps(run(json.load(sys.stdin), profile), ensure_ascii=False)
    )
