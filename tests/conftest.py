import pytest

from worthline.store import Vault


@pytest.fixture
def vault():
    v = Vault.create(None)
    yield v
    v.close()


@pytest.fixture
def book(vault):
    return vault.ledger
