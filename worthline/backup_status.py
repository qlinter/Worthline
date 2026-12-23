"""Track manual .wlb copies for the active login, separately from automatic snapshots."""

from datetime import date
from hashlib import sha256

from .common import stamp, uid
from .store import Ledger, connect

KIND = "independent_backup"
INTERVAL = 30


def mark_legacy(book):
    # Preserve the pre-login history, but those files only open from the sign-in page.
    for row in book.all(KIND):
        book.put(KIND, {**row, "beforeLogin": True})


def status(book, on):
    copies = [row for row in book.all(KIND) if not row.get("beforeLogin")]
    latest = copies[-1] if copies else {}
    exported = latest.get("exported", "")
    verified = max((row.get("verified", "") for row in copies), default="")

    def age(at):
        return max(0, (date.fromisoformat(on) - date.fromisoformat(at[:10])).days) if at else None

    export_days, verify_days = age(exported), age(verified)
    last = latest.get("verified", "")
    return {
        "exported": exported,
        "filename": latest.get("filename", ""),
        "destination": latest.get("destination", ""),
        "verifiedEarlier": bool(verified and verified != last),
        "verified": verified,
        "exportDays": export_days,
        "verifyDays": verify_days,
        "latestVerified": bool(latest.get("verified")),
        "interval": INTERVAL,
        "exportDue": export_days is None or export_days >= INTERVAL,
        "verifyDue": bool(copies) and (not last or age(last) >= INTERVAL),
    }


def create(vault, password, *, reason, identifier, destination=None):
    at = stamp()
    download = reason == "download"
    name = (
        f"Worthline-{at[:10]}-{at[11:19].replace(':', '')}-{identifier}-{uid()[:6]}.wlb"
        if download
        else vault.backup_name(reason, destination=destination, identifier=identifier)
    )
    # The exported image contains its own timestamp. Only the active book knows the
    # final file digest. Taking a local copy of that book cannot verify this export.
    # A SQLite connection loaded with deserialize() may serialize the previous
    # committed image while a write transaction is open. Build the portable
    # snapshot in a separate in-memory connection and commit its timestamp first.
    snapshot = connect()
    try:
        vault.ledger.db.backup(snapshot)
        row = Ledger(snapshot).put(
            KIND,
            dict(
                exported=at, verified="", filename=name, destination="download" if download else "folder"
            ),
        )
        blob = vault.bytes(password, image=snapshot.serialize())
    finally:
        snapshot.close()
    with vault.change(background=True) as book:
        if not download:
            vault.backup(reason, blob=blob, destination=destination, identifier=identifier, filename=name)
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


def reset_for_copy(book):
    """A different login cannot verify portable files under the previous name."""
    for copy in book.all(KIND):
        book.remove(KIND, copy["id"])
