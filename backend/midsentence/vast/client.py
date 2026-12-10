"""Thin async client for the Vast REST API (docs.vast.ai). The key is only ever placed in the auth header."""

from __future__ import annotations

from typing import Any

import httpx

BASE_URL = "https://console.vast.ai"


class VastError(RuntimeError):
    def __init__(self, status: int, body: str):
        super().__init__(f"Vast API {status}: {body[:300]}")
        self.status = status


class VastClient:
    def __init__(self, api_key: str, transport: httpx.AsyncBaseTransport | None = None):
        self._http = httpx.AsyncClient(base_url=BASE_URL, headers={"Authorization": f"Bearer {api_key}"},
                                       timeout=30, transport=transport, follow_redirects=True)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _call(self, method: str, path: str, **kw: Any) -> Any:
        r = await self._http.request(method, path, **kw)
        if r.status_code >= 400:
            raise VastError(r.status_code, r.text)
        try:
            return r.json()
        except ValueError as e:
            raise VastError(r.status_code, f"non-JSON response from {method} {path}: {r.text[:120]!r}") from e

    async def search_offers(self, offer_type: str, gpu_names: list[str], min_gpu_ram_mb: int, num_gpus: int,
                            limit: int = 500) -> list[dict[str, Any]]:
        """offer_type: 'ondemand' | 'bid'. Returns verified and unverified offers; filtering is done locally so
        the UI can show why each one was excluded."""
        body = {"type": offer_type, "limit": limit, "gpu_name": {"in": gpu_names}, "num_gpus": {"eq": num_gpus},
                "gpu_ram": {"gte": min_gpu_ram_mb}, "verified": {"in": [True, False]}, "rentable": {"eq": True}, "order": [["dph_total", "asc"]]}
        offers = (await self._call("POST", "/api/v0/bundles/", json=body)).get("offers", [])
        offers = [offers] if isinstance(offers, dict) else offers
        tag = "interruptible" if offer_type == "bid" else "on_demand"
        return [{**o, "_type": tag} for o in offers]  # is_bid in the response is not reliable; see offers.offer_type

    async def create_instance(self, offer_id: int, *, image: str, disk_gb: float, label: str, onstart: str = "",
                              env: dict[str, str] | None = None, bid_price: float | None = None) -> int:
        body: dict[str, Any] = {"image": image, "disk": disk_gb, "label": label, "runtype": "ssh_direct",
                                "onstart": onstart, "env": env or {}, "cancel_unavail": True}
        if bid_price is not None:
            body["price"] = bid_price
        res = await self._call("PUT", f"/api/v0/asks/{offer_id}/", json=body)
        if not res.get("success") or "new_contract" not in res:
            raise VastError(200, str(res))
        return int(res["new_contract"])

    async def get_instance(self, instance_id: int) -> dict[str, Any] | None:
        try:
            return (await self._call("GET", f"/api/v0/instances/{instance_id}/")).get("instances")
        except VastError as e:
            if e.status == 404:
                return None
            raise

    async def list_instances(self) -> list[dict[str, Any]]:
        # v0 list is deprecated (410). v1 is keyset-paginated, 25 per page.
        out: list[dict[str, Any]] = []
        token: str | None = None
        for _ in range(40):
            page = await self._call("GET", "/api/v1/instances/", params={"after_token": token} if token else None)
            out.extend(page.get("instances", []))
            token = page.get("next_token")
            if not token:
                break
        return out

    async def destroy_instance(self, instance_id: int) -> None:
        try:
            await self._call("DELETE", f"/api/v0/instances/{instance_id}/")
        except VastError as e:
            if e.status != 404:  # already gone is success
                raise

    async def set_state(self, instance_id: int, state: str) -> None:
        assert state in ("running", "stopped")
        await self._call("PUT", f"/api/v0/instances/{instance_id}/", json={"state": state})

    async def list_ssh_keys(self) -> list[dict[str, Any]]:
        res = await self._call("GET", "/api/v0/ssh/")  # bare array; public key text is under "key"
        return res if isinstance(res, list) else res.get("keys", [])

    async def add_ssh_key(self, public_key: str) -> None:
        """Account-level key: Vast installs it on every instance created afterwards."""
        await self._call("POST", "/api/v0/ssh/", json={"ssh_key": public_key})

    async def credit(self) -> float:
        return float((await self._call("GET", "/api/v0/users/current/")).get("credit") or 0.0)
