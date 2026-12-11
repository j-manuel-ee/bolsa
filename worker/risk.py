"""Reglas de riesgo: convierten un Portafolio en una lista de Alertas (sin I/O)."""
import html
from dataclasses import dataclass

import config
from portfolio import Portafolio, Posicion


@dataclass(frozen=True)
class Alerta:
    ticker: str
    familia: str     # p. ej. CAIDA_DIA
    nivel: float     # umbral alcanzado (0 si no aplica)
    mensaje: str     # HTML de Telegram

    @property
    def tipo(self) -> str:
        """Valor que se guarda en alertas_log.tipo_alerta, p. ej. CAIDA_DIA_5."""
        return f"{self.familia}_{self.nivel:g}" if self.nivel else self.familia


def _nivel(valor: float, umbrales: tuple[float, ...]) -> float | None:
    """Mayor umbral que `valor` alcanza (o None)."""
    alcanzados = [u for u in umbrales if valor >= u]
    return max(alcanzados) if alcanzados else None


def _alertas_posicion(pos: Posicion) -> list[Alerta]:
    t = html.escape(pos.ticker)
    estado = f"Tu posición: ${pos.valor_usd:,.2f} USD ({pos.pl_pct_usd:+.2f}% vs. costo)"
    alertas: list[Alerta] = []

    d = pos.dia_pct
    if d is not None:
        if nivel := _nivel(-d, config.CAIDA_DIA):
            alertas.append(Alerta(pos.ticker, "CAIDA_DIA", nivel, (
                f"🔻 <b>{t}</b> cae {abs(d):.2f}% hoy\n"
                f"Precio ${pos.precio:,.2f} (cierre previo ${pos.cierre_previo:,.2f})\n{estado}")))
        if nivel := _nivel(d, config.SUBIDA_DIA):
            alertas.append(Alerta(pos.ticker, "SUBIDA_DIA", nivel, (
                f"🟢 <b>{t}</b> sube {d:.2f}% hoy\n"
                f"Precio ${pos.precio:,.2f} (cierre previo ${pos.cierre_previo:,.2f})\n{estado}")))

    if nivel := _nivel(-pos.pl_pct_usd, config.PERDIDA_POSICION):
        alertas.append(Alerta(pos.ticker, "PERDIDA_POSICION", nivel, (
            f"⚠️ <b>{t}</b> acumula {pos.pl_pct_usd:+.2f}% frente a tu costo promedio "
            f"(${pos.precio_prom_usd:,.2f})\n"
            f"Resultado: {pos.pl_usd:+,.2f} USD · {pos.pl_mxn:+,.2f} MXN (con efecto dólar)")))

    if nivel := _nivel(pos.pl_pct_usd, config.GANANCIA_POSICION):
        alertas.append(Alerta(pos.ticker, "GANANCIA_POSICION", nivel, (
            f"🎯 <b>{t}</b> acumula {pos.pl_pct_usd:+.2f}% frente a tu costo promedio "
            f"(${pos.precio_prom_usd:,.2f})\n"
            f"Resultado: {pos.pl_usd:+,.2f} USD · {pos.pl_mxn:+,.2f} MXN (con efecto dólar)")))
    return alertas


def _alertas_tc(p: Portafolio) -> list[Alerta]:
    d = p.tc_dia_pct
    if d is None:
        return []
    nivel = _nivel(abs(d), config.MOV_TC_DIA)
    if not nivel:
        return []
    verbo, icono = ("sube", "💵⬆️") if d > 0 else ("baja", "💵⬇️")
    return [Alerta("USDMXN", "TC_DIA", nivel, (
        f"{icono} <b>USD/MXN</b> {verbo} {abs(d):.2f}% hoy → ${p.tc_actual:.4f}\n"
        f"Impacto en tu portafolio hoy: {p.impacto_tc_dia_mxn:+,.2f} MXN"))]


def evaluar(p: Portafolio) -> list[Alerta]:
    alertas: list[Alerta] = []
    for pos in p.posiciones:
        alertas += _alertas_posicion(pos)
    alertas += _alertas_tc(p)
    return alertas
