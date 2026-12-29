"""macOS login Keychain. Only fixed service + verified UUID, never argv or stdout."""

from ctypes import CDLL, c_void_p, c_uint32, c_char_p, byref, string_at
from uuid import UUID

SERVICE = b"fit-log.garmin.v2"


def keychain(uid, action, value=None):
    account = str(UUID(uid)).encode("ascii")
    lib = CDLL("/System/Library/Frameworks/Security.framework/Security")
    cf = CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    cf.CFRelease.argtypes = [c_void_p]
    cf.CFRelease.restype = None
    item, buf, size = c_void_p(), c_void_p(), c_uint32()
    args = (None, len(SERVICE), c_char_p(SERVICE), len(account), c_char_p(account))
    status = lib.SecKeychainFindGenericPassword(
        *args, byref(size), byref(buf), byref(item)
    )
    if status not in (0, -25300):
        raise RuntimeError("keychain unavailable")
    try:
        if action == "read":
            return None if status else string_at(buf, size.value).decode("ascii")
        if action == "remove":
            if not status and lib.SecKeychainItemDelete(item):
                raise RuntimeError("remove failed")
            return
        if action != "save" or not value:
            raise ValueError("invalid action")
        data = value.encode("ascii")
        rc = (
            lib.SecKeychainAddGenericPassword(*args, len(data), c_char_p(data), None)
            if status
            else lib.SecKeychainItemModifyAttributesAndData(
                item, None, len(data), c_char_p(data)
            )
        )
        if rc:
            raise RuntimeError("keychain update failed")
    finally:
        if buf:
            lib.SecKeychainItemFreeContent(None, buf)
        if item:
            cf.CFRelease(item)
