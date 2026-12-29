"""Generate an unpaired Apple Shortcut for signing locally; never pass a user key."""

import plistlib
import sys
import uuid
from pathlib import Path
from urllib.parse import urlsplit


def workflow(origin):
    url = urlsplit(origin)
    if not (
        url.scheme == "https"
        and url.hostname
        and url.netloc == origin[8:]
        and not url.username
        and "@" not in origin
    ):
        raise ValueError("expected HTTPS origin")
    actions = []

    def action(name, **params):
        identifier = str(uuid.uuid4()).upper()
        actions.append(
            dict(
                WFWorkflowActionIdentifier="is.workflow.actions." + name,
                WFWorkflowActionParameters=dict(UUID=identifier, **params),
            )
        )
        return identifier

    def wrap(kind, value):
        return dict(WFSerializationType="WF" + kind, Value=value)

    def out(ref, name):
        return dict(Type="ActionOutput", OutputUUID=ref, OutputName=name)

    def token(ref, name):
        return wrap(
            "TextTokenString",
            dict(string="\ufffc", attachmentsByRange={"{0, 1}": out(ref, name)}),
        )

    key = action("gettext", WFTextActionText="")
    image = action(
        "image.convert",
        WFInput=wrap("TextTokenAttachment", dict(Type="ExtensionInput")),
        WFImageFormat="PNG",
        WFImagePreserveMetadata=False,
    )
    header = dict(
        WFItemType=0,
        WFKey=wrap("TextTokenString", dict(string="X-Fit-Key")),
        WFValue=token(key, "Text"),
    )
    response = action(
        "downloadurl",
        WFURL=origin + "/api/nutrition/inbody/share",
        WFHTTPMethod="POST",
        WFHTTPBodyType="File",
        WFRequestVariable=wrap("TextTokenAttachment", out(image, "Converted Image")),
        WFHTTPHeaders=wrap(
            "DictionaryFieldValue", dict(WFDictionaryFieldValueItems=[header])
        ),
    )
    action("showresult", Text=token(response, "Contents of URL"))
    question = dict(
        ParameterKey="WFTextActionText",
        Category="Parameter",
        ActionIndex=0,
        Text="請貼上「Fit Log → 設定 → InBody+」產生的個人捷徑金鑰。請勿分享設定後的捷徑。",
        DefaultValue="",
    )
    return dict(
        WFWorkflowName="Fit Log InBody",
        WFWorkflowTypes=["ActionExtension"],
        WFWorkflowHasShortcutInputVariables=True,
        WFWorkflowInputContentItemClasses=["WFImageContentItem"],
        WFWorkflowActions=actions,
        WFWorkflowImportQuestions=[question],
        WFWorkflowIcon=dict(
            WFWorkflowIconStartColor=1440408063, WFWorkflowIconGlyphNumber=61440
        ),
    )


if __name__ == "__main__":
    Path(sys.argv[2]).write_bytes(
        plistlib.dumps(workflow(sys.argv[1]), fmt=plistlib.FMT_BINARY)
    )
