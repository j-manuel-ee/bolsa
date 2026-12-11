"""Compras (Supabase) -> posiciones valuadas en USD y MXN.

Descomposición del resultado en MXN, lote por lote
(M = monto USD, V = valor actual USD, T0 = TC de compra, T = TC actual):

    Efecto acción = (V - M) * T0     ganancia/pérdida de la acción, al TC con el que compraste
    Efecto dólar  =  V * (T - T0)    cambio del dólar aplicado a lo que hoy vale tu posición
    Suma          =  V*T - M*T0      = resultado total en MXN

El término cruzado (ganancia en USD x cambio de TC) se asigna al efecto dólar.
"""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date

import db
from market import Mercado


@dataclass(frozen=True)
class Compra:
    id: int
    fecha: date
    ticker: str
    nombre: str
    sector: str
    monto_usd: float
    precio_compra_usd: float
    tc_compra_mxn: float

    @property
    def acciones(self) -> float:
        return self.monto_usd / self.precio_compra_usd


def cargar_compras() -> list[Compra]:
    filas = db.select("compras", {"select": "*", "order": "fecha.asc,id.asc"})
    return [
        Compra(
            id=f["id"],
            fecha=date.fromisoformat(f["fecha"][:10]),
            ticker=f["ticker"].upper(),
            nombre=f.get("nombre") or f["ticker"],
            sector=f.get("sector") or "Sin sector",
            monto_usd=float(f["monto_usd"]),
            precio_compra_usd=float(f["precio_compra_usd"]),
            tc_compra_mxn=float(f["tc_compra_mxn"]),
        )
        for f in filas
    ]


@dataclass(frozen=True)
class Posicion:
    ticker: str
    nombre: str
    sector: str
    acciones: float
    costo_usd: float
    costo_mxn: float
    precio: float
    cierre_previo: float | None
    tc: float
    efecto_accion_mxn: float
    efecto_dolar_mxn: float

    @property
    def precio_prom_usd(self) -> float:
        return self.costo_usd / self.acciones

    @property
    def valor_usd(self) -> float:
        return self.acciones * self.precio

    @property
    def valor_mxn(self) -> float:
        return self.valor_usd * self.tc

    @property
    def pl_usd(self) -> float:
        return self.valor_usd - self.costo_usd

    @property
    def pl_pct_usd(self) -> float:
        return self.pl_usd / self.costo_usd * 100

    @property
    def pl_mxn(self) -> float:
        return self.valor_mxn - self.costo_mxn

    @property
    def pl_pct_mxn(self) -> float:
        return self.pl_mxn / self.costo_mxn * 100

    @property
    def dia_usd(self) -> float | None:
        if not self.cierre_previo:
            return None
        return self.acciones * (self.precio - self.cierre_previo)

    @property
    def dia_pct(self) -> float | None:
        if not self.cierre_previo:
            return None
        return (self.precio / self.cierre_previo - 1) * 100


@dataclass(frozen=True)
class Portafolio:
    posiciones: tuple[Posicion, ...]
    tc_actual: float
    tc_cierre_previo: float | None
    sin_precio: tuple[str, ...]

    def _suma(self, atributo: str) -> float:
        return sum(getattr(p, atributo) for p in self.posiciones)

    @property
    def valor_usd(self) -> float:
        return self._suma("valor_usd")

    @property
    def valor_mxn(self) -> float:
        return self._suma("valor_mxn")

    @property
    def costo_usd(self) -> float:
        return self._suma("costo_usd")

    @property
    def costo_mxn(self) -> float:
        return self._suma("costo_mxn")

    @property
    def efecto_accion_mxn(self) -> float:
        return self._suma("efecto_accion_mxn")

    @property
    def efecto_dolar_mxn(self) -> float:
        return self._suma("efecto_dolar_mxn")

    @property
    def pl_usd(self) -> float:
        return self.valor_usd - self.costo_usd

    @property
    def pl_mxn(self) -> float:
        return self.valor_mxn - self.costo_mxn

    @property
    def pl_pct_mxn(self) -> float:
        return self.pl_mxn / self.costo_mxn * 100

    @property
    def tc_compra_prom(self) -> float:
        return self.costo_mxn / self.costo_usd

    @property
    def dia_usd(self) -> float | None:
        movs = [p.dia_usd for p in self.posiciones if p.dia_usd is not None]
        return sum(movs) if movs else None

    @property
    def dia_pct(self) -> float | None:
        if self.dia_usd is None:
            return None
        base = self.valor_usd - self.dia_usd
        return self.dia_usd / base * 100 if base > 0 else None

    @property
    def tc_dia_pct(self) -> float | None:
        if not self.tc_cierre_previo:
            return None
        return (self.tc_actual / self.tc_cierre_previo - 1) * 100

    @property
    def impacto_tc_dia_mxn(self) -> float:
        """Cuánto movió el dólar el valor de tu portafolio hoy (en MXN)."""
        if not self.tc_cierre_previo:
            return 0.0
        return self.valor_usd * (self.tc_actual - self.tc_cierre_previo)

    def pesos_por_sector(self) -> dict[str, float]:
        total = self.valor_usd
        pesos: dict[str, float] = defaultdict(float)
        for p in self.posiciones:
            pesos[p.sector] += p.valor_usd / total * 100
        return dict(pesos)


def valuar(compras: list[Compra], mercado: Mercado) -> Portafolio:
    tc = mercado.usdmxn.precio
    lotes: dict[str, list[Compra]] = defaultdict(list)
    for c in compras:
        lotes[c.ticker].append(c)

    posiciones: list[Posicion] = []
    sin_precio: list[str] = []
    for ticker, cs in sorted(lotes.items()):
        cot = mercado.acciones.get(ticker)
        if cot is None:
            sin_precio.append(ticker)
            continue
        posiciones.append(Posicion(
            ticker=ticker,
            nombre=cs[-1].nombre,
            sector=cs[-1].sector,
            acciones=sum(c.acciones for c in cs),
            costo_usd=sum(c.monto_usd for c in cs),
            costo_mxn=sum(c.monto_usd * c.tc_compra_mxn for c in cs),
            precio=cot.precio,
            cierre_previo=cot.cierre_previo,
            tc=tc,
            efecto_accion_mxn=sum((c.acciones * cot.precio - c.monto_usd) * c.tc_compra_mxn for c in cs),
            efecto_dolar_mxn=sum(c.acciones * cot.precio * (tc - c.tc_compra_mxn) for c in cs),
        ))
    return Portafolio(tuple(posiciones), tc, mercado.usdmxn.cierre_previo, tuple(sin_precio))
