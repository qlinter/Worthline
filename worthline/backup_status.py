"""Track portable .wlb exports separately from the automatic and manual local copies."""

from datetime import date
from hashlib import sha256

from .common import stamp
from .store import Ledger, connect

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
    return {
        "exported": exported,
        "verified": verified,
        "exportDays": export_days,
        "verifyDays": verify_days,
        "latestVerified": bool(latest.get("verified")),
        "interval": INTERVAL,
        "exportDue": export_days is None or export_days >= INTERVAL,
        "verifyDue": bool(copies)
        and (not latest.get("verified") or verify_days is None or verify_days >= INTERVAL),
    }


def export(vault, password, *, to_folder=False, destination=None, identifier=None):
    # The exported image contains its own timestamp. Only the active book knows the
    # final file digest. Taking a local copy of that book cannot verify this export.
    # A SQLite connection loaded with deserialize() may serialize the previous
    # committed image while a write transaction is open. Build the portable
    # snapshot in a separate in-memory connection and commit its timestamp first.
    snapshot = connect()
    try:
        vault.ledger.db.backup(snapshot)
        row = Ledger(snapshot).put(KIND, {"exported": stamp(), "verified": ""})
        blob = vault.bytes(password, image=snapshot.serialize())
    finally:
        snapshot.close()
    with vault.change(background=True) as book:
        if destination is not None:
            name = vault.backup("export", blob=blob, destination=destination, identifier=identifier)
        elif to_folder:
            name = vault.backup("independent", blob=blob)
        book.put(KIND, {**row, "digest": sha256(blob).hexdigest()})
    return name if to_folder or destination is not None else blob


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
