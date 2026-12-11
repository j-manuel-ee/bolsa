"""Punto de entrada del vigilante.

    python run_check.py --modo auto        # lo que usa GitHub Actions
    python run_check.py --modo test        # verifica Supabase + Yahoo + Telegram
    python run_check.py --modo resumen --forzar --dry-run
"""
import argparse
import html
import sys

from dotenv import load_dotenv

import market
import notifier
import portfolio
import risk


def _argumentos(argv):
    ap = argparse.ArgumentParser(description="Vigilante de portafolio")
    ap.add_argument("--modo", choices=["auto", "monitor", "resumen", "test"], default="auto")
    ap.add_argument("--forzar", action="store_true", help="ignora horario de bolsa y feriados")
    ap.add_argument("--dry-run", action="store_true", help="imprime en vez de enviar y registrar")
    return ap.parse_args(argv)


def _resolver_modo(modo: str, ahora, forzar: bool) -> str | None:
    if modo == "test":
        return modo
    if modo == "auto":
        if forzar or market.mercado_abierto(ahora):
            return "monitor"
        return "resumen" if market.listo_para_resumen(ahora) else None
    if forzar:
        return modo
    en_ventana = market.mercado_abierto(ahora) if modo == "monitor" else market.listo_para_resumen(ahora)
    return modo if en_ventana else None


def _modo_test(dry_run: bool) -> None:
    compras = portfolio.cargar_compras()
    mercado = market.obtener_mercado([c.ticker for c in compras])
    lineas = [
        "✅ <b>Prueba de conexión exitosa</b>",
        f"Supabase: {len(compras)} compra(s) leída(s)",
        f"USD/MXN: {mercado.usdmxn.precio:.4f}",
    ]
    lineas += [f"{html.escape(t)}: ${c.precio:,.2f}" for t, c in mercado.acciones.items()]
    if mercado.faltantes:
        lineas.append("⚠️ Sin precio: " + html.escape(", ".join(mercado.faltantes)))
    texto = "\n".join(lineas)
    print(texto) if dry_run else notifier.enviar_telegram(texto)


def main(argv=None) -> int:
    load_dotenv()  # local: lee worker/.env · en GitHub Actions no existe y se usan los Secrets
    args = _argumentos(argv)
    ahora = market.ahora_ny()
    dia = ahora.date().isoformat()

    modo = _resolver_modo(args.modo, ahora, args.forzar)
    if modo is None:
        print(f"[{ahora:%a %H:%M} NY] Fuera de ventana para '{args.modo}': nada que hacer.")
        return 0
    print(f"[{ahora:%a %Y-%m-%d %H:%M} NY] modo={modo}")

    if modo == "test":
        _modo_test(args.dry_run)
        return 0

    compras = portfolio.cargar_compras()
    if not compras:
        print("No hay compras registradas todavía.")
        return 0
    mercado = market.obtener_mercado([c.ticker for c in compras])

    if not (args.forzar or market.hubo_sesion(mercado, ahora.date())):
        print("La bolsa no operó hoy (feriado): nada que hacer.")
        return 0

    p = portfolio.valuar(compras, mercado)

    if modo == "monitor":
        alertas = risk.evaluar(p)
        enviadas = notifier.notificar(
            alertas, dia,
            titulo=f"🚨 <b>Alertas de portafolio</b> · {ahora:%H:%M} NY",
            dry_run=args.dry_run,
        )
        print(f"{len(alertas)} condición(es) detectada(s); {enviadas} alerta(s) nueva(s).")
    else:
        resumen = risk.Alerta("PORTAFOLIO", "RESUMEN_DIARIO", 0, notifier.formatear_resumen(p, dia))
        enviadas = notifier.notificar([resumen], dia, dry_run=args.dry_run)
        print("Resumen enviado." if enviadas else "El resumen de hoy ya se había enviado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
