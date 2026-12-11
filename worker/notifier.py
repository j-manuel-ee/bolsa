"""Envío por Telegram + bloqueo anti-spam en alertas_log."""
import html
import os
import re
import time

import requests

import config
import db
from portfolio import Portafolio
from risk import Alerta

TELEGRAM_LIMITE = 4000          # el máximo real de Telegram es 4096
TIMEOUT = 20
_RE_NIVEL = re.compile(r"^(?P<familia>.+)_(?P<nivel>\d+(?:\.\d+)?)$")
_RE_TAGS = re.compile(r"<[^>]+>")


# ---------- Telegram ----------

def _partir(texto: str) -> list[str]:
    if len(texto) <= TELEGRAM_LIMITE:
        return [texto]
    trozos, actual = [], ""
    for bloque in texto.split("\n\n"):
        if actual and len(actual) + len(bloque) + 2 > TELEGRAM_LIMITE:
            trozos.append(actual)
            actual = bloque
        else:
            actual = f"{actual}\n\n{bloque}" if actual else bloque
    trozos.append(actual)
    return trozos


def enviar_telegram(texto: str) -> None:
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    chat_id = os.environ["TELEGRAM_CHAT_ID"]
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    for trozo in _partir(texto):
        for _ in range(3):
            resp = requests.post(url, timeout=TIMEOUT, json={
                "chat_id": chat_id,
                "text": trozo,
                "parse_mode": "HTML",
                "disable_web_page_preview": True,
            })
            if resp.status_code == 429:   # límite de Telegram: esperar lo que pida
                time.sleep(resp.json().get("parameters", {}).get("retry_after", 3) + 1)
                continue
            if not resp.ok:
                raise RuntimeError(f"Telegram respondió {resp.status_code}: {resp.text[:300]}")
            break
        else:
            raise RuntimeError("Telegram: demasiados reintentos por límite de envío (429)")


# ---------- Anti-spam ----------

def _separar(tipo: str) -> tuple[str, float]:
    """'CAIDA_DIA_5' -> ('CAIDA_DIA', 5.0); 'RESUMEN_DIARIO' -> ('RESUMEN_DIARIO', 0.0)."""
    m = _RE_NIVEL.match(tipo)
    return (m["familia"], float(m["nivel"])) if m else (tipo, 0.0)


def _previas_de_hoy(dia: str) -> set[tuple[str, str, float]]:
    filas = db.select("alertas_log", {"select": "ticker,tipo_alerta", "dia": f"eq.{dia}"})
    return {(f["ticker"], *_separar(f["tipo_alerta"])) for f in filas}


def _cubierta(a: Alerta, previas: set[tuple[str, str, float]]) -> bool:
    """Ya se avisó hoy lo mismo (o algo igual o más grave) para este ticker."""
    return any(t == a.ticker and f == a.familia and n >= a.nivel for t, f, n in previas)


def _plano(texto: str) -> str:
    return html.unescape(_RE_TAGS.sub("", texto))


def notificar(alertas: list[Alerta], dia: str, titulo: str | None = None, dry_run: bool = False) -> int:
    """Envía solo las alertas nuevas del día, en un único mensaje. Devuelve cuántas envió."""
    previas = _previas_de_hoy(dia)
    nuevas = [a for a in alertas if not _cubierta(a, previas)]
    if not nuevas:
        return 0
    cuerpo = "\n\n".join(a.mensaje for a in nuevas)
    texto = f"{titulo}\n\n{cuerpo}" if titulo else cuerpo
    if dry_run:
        print(texto)
        return len(nuevas)
    enviar_telegram(texto)
    db.insert("alertas_log", [
        {"dia": dia, "ticker": a.ticker, "tipo_alerta": a.tipo, "mensaje": _plano(a.mensaje)}
        for a in nuevas
    ], on_conflict="ticker,tipo_alerta,dia")
    return len(nuevas)


# ---------- Resumen diario ----------

def formatear_resumen(p: Portafolio, dia: str) -> str:
    e = html.escape
    lineas = [
        f"📊 <b>Resumen al cierre · {dia}</b>",
        "",
        f"💼 <b>Valor:</b> ${p.valor_usd:,.2f} USD · ${p.valor_mxn:,.2f} MXN",
        f"💰 <b>Invertido:</b> ${p.costo_usd:,.2f} USD · ${p.costo_mxn:,.2f} MXN",
        f"📈 <b>Resultado:</b> {p.pl_mxn:+,.2f} MXN ({p.pl_pct_mxn:+.2f}%)",
        f"   • Por las acciones: {p.efecto_accion_mxn:+,.2f} MXN",
        f"   • Por el dólar: {p.efecto_dolar_mxn:+,.2f} MXN",
        f"💵 USD/MXN: {p.tc_actual:.4f} (tu compra promedio: {p.tc_compra_prom:.4f})",
    ]
    if p.dia_pct is not None:
        lineas.append(f"🗓 Hoy: {p.dia_usd:+,.2f} USD ({p.dia_pct:+.2f}%)")

    ordenadas = sorted(p.posiciones, key=lambda x: -x.valor_usd)
    filas = [f"{'Emisora':<7} {'Valor USD':>9} {'Hoy':>6} {'Total':>7}"]
    for pos in ordenadas[:config.MAX_FILAS_RESUMEN]:
        hoy = f"{pos.dia_pct:+.1f}%" if pos.dia_pct is not None else "n/d"
        filas.append(f"{pos.ticker:<7} {pos.valor_usd:>9,.2f} {hoy:>6} {pos.pl_pct_usd:>+6.1f}%")
    if len(ordenadas) > config.MAX_FILAS_RESUMEN:
        filas.append(f"… y {len(ordenadas) - config.MAX_FILAS_RESUMEN} más")
    lineas += ["", f"<pre>{e(chr(10).join(filas))}</pre>", "", "🧩 <b>Diversificación por sector</b>"]

    for sector, peso in sorted(p.pesos_por_sector().items(), key=lambda kv: -kv[1]):
        aviso = " ⚠️ concentrado" if peso > config.CONCENTRACION_MAX_PCT else ""
        lineas.append(f"• {e(sector)}: {peso:.0f}%{aviso}")

    if p.sin_precio:
        lineas += ["", "⚠️ Sin precio hoy: " + e(", ".join(p.sin_precio))]
    return "\n".join(lineas)
