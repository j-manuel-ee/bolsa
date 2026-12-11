"""Horario de la bolsa de Nueva York y descarga de precios (yfinance)."""
import time
from dataclasses import dataclass
from datetime import date, datetime, time as hora
from zoneinfo import ZoneInfo

import yfinance as yf

NY = ZoneInfo("America/New_York")
USDMXN_YAHOO = "USDMXN=X"

APERTURA = hora(9, 30)
CIERRE = hora(16, 0)
RESUMEN_DESDE = hora(16, 10)   # margen para que Yahoo publique el cierre oficial
RESUMEN_HASTA = hora(20, 0)


@dataclass(frozen=True)
class Cotizacion:
    precio: float
    cierre_previo: float | None
    fecha_barra: date          # fecha (hora de NY) de la última vela diaria


@dataclass(frozen=True)
class Mercado:
    acciones: dict[str, Cotizacion]
    usdmxn: Cotizacion
    faltantes: tuple[str, ...]  # tickers sin precio


def ahora_ny() -> datetime:
    return datetime.now(NY)


def mercado_abierto(ahora: datetime) -> bool:
    return ahora.weekday() < 5 and APERTURA <= ahora.time() < CIERRE


def listo_para_resumen(ahora: datetime) -> bool:
    return ahora.weekday() < 5 and RESUMEN_DESDE <= ahora.time() < RESUMEN_HASTA


def hubo_sesion(mercado: Mercado, hoy: date) -> bool:
    """Detecta feriados: si ninguna vela es de hoy, la bolsa no operó."""
    return any(c.fecha_barra == hoy for c in mercado.acciones.values())


def _yahoo(ticker: str) -> str:
    return ticker.strip().upper().replace(".", "-")   # BRK.B -> BRK-B


def _cotizar(simbolo: str, reintentos: int = 3) -> Cotizacion:
    ultimo_error: Exception | None = None
    for intento in range(1, reintentos + 1):
        try:
            df = yf.Ticker(simbolo).history(period="10d", interval="1d", auto_adjust=False)
            if df.empty or "Close" not in df:
                raise ValueError("sin datos")
            cierres = df["Close"].dropna()
            if cierres.empty:
                raise ValueError("sin cierres")
            precio = float(cierres.iloc[-1])
            if not precio > 0:                      # también atrapa NaN
                raise ValueError(f"precio inválido: {precio}")
            previo = float(cierres.iloc[-2]) if len(cierres) > 1 else None
            return Cotizacion(precio, previo, cierres.index[-1].date())
        except Exception as exc:                    # yfinance lanza errores muy variados
            ultimo_error = exc
            if intento < reintentos:
                time.sleep(2 * intento)
    raise RuntimeError(f"No se pudo cotizar {simbolo}: {ultimo_error}")


def obtener_mercado(tickers: list[str]) -> Mercado:
    acciones: dict[str, Cotizacion] = {}
    faltantes: list[str] = []
    for ticker in sorted(set(tickers)):
        try:
            acciones[ticker] = _cotizar(_yahoo(ticker))
        except RuntimeError as exc:
            print(f"AVISO: {exc}")
            faltantes.append(ticker)
    if tickers and not acciones:
        raise RuntimeError("Yahoo Finance no devolvió precio para ninguna emisora")
    usdmxn = _cotizar(USDMXN_YAHOO)                 # sin TC no hay valuación en MXN: falla fuerte
    return Mercado(acciones, usdmxn, tuple(faltantes))
