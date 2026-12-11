"""Acceso mínimo a Supabase vía PostgREST (sin SDK: menos dependencias, arranque rápido)."""
import os

import requests

TIMEOUT = 20


def _base() -> str:
    return os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1"


def _headers(extra: dict | None = None) -> dict:
    key = os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):  # llave legacy (JWT) también va como Bearer; las sb_secret_... no
        headers["Authorization"] = f"Bearer {key}"
    if extra:
        headers.update(extra)
    return headers


def _verificar(resp: requests.Response, accion: str) -> None:
    if not resp.ok:
        raise RuntimeError(f"Supabase {accion} falló ({resp.status_code}): {resp.text[:300]}")


def select(tabla: str, params: dict | None = None) -> list[dict]:
    resp = requests.get(f"{_base()}/{tabla}", headers=_headers(), params=params or {}, timeout=TIMEOUT)
    _verificar(resp, f"SELECT {tabla}")
    return resp.json()


def insert(tabla: str, filas: list[dict], on_conflict: str | None = None) -> None:
    """Inserta filas. Con on_conflict ('col1,col2') ignora duplicados en vez de fallar."""
    prefer = "return=minimal"
    params = {}
    if on_conflict:
        prefer += ",resolution=ignore-duplicates"
        params["on_conflict"] = on_conflict
    resp = requests.post(
        f"{_base()}/{tabla}",
        headers=_headers({"Prefer": prefer}),
        params=params,
        json=filas,
        timeout=TIMEOUT,
    )
    _verificar(resp, f"INSERT {tabla}")
