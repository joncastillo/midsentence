"""HTTP surface of the rental manager. Every spending action is an explicit POST from the UI."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from .client import VastError
from .manager import RentalManager, RentalRefused

router = APIRouter(prefix="/api/vast")


def mgr(request: Request) -> RentalManager:
    return request.app.state.rentals


class RentBody(BaseModel):
    offer_key: str | None = None     # "<type>:<id>" from /offers; None = top-ranked eligible offer
    speedtest_only: bool = False     # destroy right after the speed test
    confirmed: bool = False          # required for the very first rental


class ShutdownBody(BaseModel):
    action: Literal["destroy", "stop"] = "destroy"


@router.get("/offers")
async def offers(request: Request) -> dict[str, Any]:
    try:
        return await mgr(request).fetch_offers()
    except VastError as e:
        raise HTTPException(502, str(e)) from e


@router.get("/history")
def history(request: Request) -> list[dict[str, Any]]:
    return mgr(request).price_history()


@router.post("/rent")
async def rent(body: RentBody, request: Request) -> dict[str, Any]:
    try:
        await mgr(request).start(body.offer_key, speedtest_only=body.speedtest_only, confirmed=body.confirmed)
    except RentalRefused as e:
        raise HTTPException(409, str(e)) from e
    return mgr(request).status()


@router.get("/status")
def status(request: Request) -> dict[str, Any]:
    return mgr(request).status()


@router.post("/keepalive")
def keepalive(request: Request) -> dict[str, Any]:
    mgr(request).touch_activity()
    return mgr(request).status()


@router.post("/shutdown")
async def shutdown(body: ShutdownBody, request: Request) -> dict[str, Any]:
    await mgr(request).shutdown(body.action, "user")
    return mgr(request).status()


@router.get("/orphans")
async def orphans(request: Request) -> list[dict[str, Any]]:
    try:
        return await mgr(request).orphans()
    except VastError as e:
        raise HTTPException(502, str(e)) from e


@router.post("/orphans/{instance_id}/destroy")
async def destroy_orphan(instance_id: int, request: Request) -> dict[str, bool]:
    try:
        await mgr(request).destroy_orphan(instance_id)
    except RentalRefused as e:
        raise HTTPException(409, str(e)) from e
    return {"ok": True}


@router.get("/blocklist")
def blocklist(request: Request) -> list[dict[str, Any]]:
    with mgr(request)._db() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM machine_blocklist ORDER BY created_at DESC")]


@router.delete("/blocklist/{machine_id}")
def unblock(machine_id: int, request: Request) -> dict[str, bool]:
    with mgr(request)._db() as conn:
        conn.execute("DELETE FROM machine_blocklist WHERE machine_id=?", (machine_id,))
    return {"ok": True}


@router.get("/rentals")
def rentals(request: Request) -> list[dict[str, Any]]:
    with mgr(request)._db() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT id, vast_instance_id, machine_id, label, pricing_mode, dph_total, status, end_reason, cost_usd,"
            " created_at, ended_at FROM rentals ORDER BY id DESC LIMIT 50")]
