"""Track user-created .wlb files across both destinations, separate from automatic copies."""

from datetime import date
from hashlib import sha256

from .common import stamp

# Keep the original record kind so earlier versions' exports still verify.
KIND = "independent_backup"
INTERVAL = 30


def status(book, on):
    copies = book.all(KIND)
    latest = copies[-1] if copies else {}
    exported = latest.get("exported", "")
    verified = max((row.get("verified", "") for row in copies), default="")

    def age(at):
        return max(0, (date.fromisoformat(on) - date.fromisoformat(at[:10])).days) if at else None

    export_days, verify_days = age(exported), age(verified)
    latest_verified = latest.get("verified", "")
    latest_verify_days = age(latest_verified)
    return {
        "exported": exported,
        "destination": latest.get("destination", ""),
        "filename": latest.get("filename", ""),
        "verified": verified,
        "exportDays": export_days,
        "verifyDays": verify_days,
        "latestVerified": bool(latest_verified),
        "verifiedEarlier": bool(verified and verified != latest_verified),
        "interval": INTERVAL,
        "exportDue": export_days is None or export_days >= INTERVAL,
        "verifyDue": bool(copies) and (latest_verify_days is None or latest_verify_days >= INTERVAL),
    }


def create(vault, password=None, *, to_folder=False):
    # The encrypted file records its creation, but only the active ledger can
    # record the final file digest. Automatic copies never become manual ones.
    with vault.change(background=True) as book:
        at = stamp()
        destination = "folder" if to_folder else "download"
        name = vault.backup_name("manual" if to_folder else "download", at)
        row = book.put(KIND, dict(exported=at, verified="", destination=destination, filename=name))
        blob = vault.bytes(password)
        if to_folder:
            vault.backup("manual", blob=blob, filename=name)
        book.put(KIND, {**row, "digest": sha256(blob).hexdigest()})
    return name, blob


def verify(vault, blob):
    """Called only after password, integrity and attachment checks have succeeded."""
    digest = sha256(blob).hexdigest()
    copies = vault.ledger.all(KIND)
    for row in reversed(copies):
        if row.get("digest") == digest:
            with vault.change(background=True) as book:
                book.put(KIND, {**row, "verified": stamp()})
            return "latest" if row["id"] == copies[-1]["id"] else "earlier"
    return "untracked"


def restored(book, blob):
    # Finish the export record in a successfully validated portable copy before
    # it becomes the active vault. Old books and local snapshots have no open row.
    copies = book.all(KIND)
    if copies and "digest" not in copies[-1]:
        book.put(KIND, {**copies[-1], "digest": sha256(blob).hexdigest(), "verified": stamp()})
