"""Local-only API client for tests using disposable data directories."""

from fastapi.testclient import TestClient

from worthline.api import create_app


def client(home):
    return TestClient(
        create_app(home, offline=True), base_url="http://127.0.0.1:8765", headers={"X-Worthline": "local"}
    )


def sign_in(http, username, password, action="create"):
    response = http.post("/api/auth", json={"action": action, "username": username, "password": password})
    assert response.status_code == 200, response.text
    token = response.json()["token"]
    http.headers.update({"Authorization": "Bearer " + token})
    return token
