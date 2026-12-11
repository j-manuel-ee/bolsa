"""Parámetros ajustables. Cambia aquí los umbrales sin tocar la lógica.

Cada tupla son niveles escalonados en %. Se envía UNA alerta por nivel y por día:
si una acción cae 3% y más tarde 5%, recibes dos avisos distintos (no uno cada 30 min).
"""

CAIDA_DIA = (3, 5, 8)            # caída de la acción en el día
SUBIDA_DIA = (4, 8)              # subida de la acción en el día
PERDIDA_POSICION = (10, 20)      # pérdida acumulada vs. tu costo (en USD)
GANANCIA_POSICION = (15, 30)     # ganancia acumulada vs. tu costo (en USD)
MOV_TC_DIA = (1, 2)              # movimiento del USD/MXN en el día (sube o baja)

CONCENTRACION_MAX_PCT = 50       # el resumen marca ⚠️ si un sector pasa de este %
MAX_FILAS_RESUMEN = 30           # límite de filas en el resumen de Telegram
