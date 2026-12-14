"""
Script: update_documentation_for_print.py
Actualiza Documentacion_Agente_Conciliador.docx con las especificaciones de 3WM,
consultas SQL, regex de DIGITOS_OC, diferencias entre Dif ML y total_difference,
y aplica configuraciones óptimas de maquetación para impresión (cantSplit, tblHeader, page_break_before).
"""

import os
import sys
import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, Inches, RGBColor

DOC_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Documentacion_Agente_Conciliador.docx")

def add_cant_split(row):
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn('w:cantSplit')) is None:
        trPr.append(OxmlElement('w:cantSplit'))

def add_tbl_header(row):
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn('w:tblHeader')) is None:
        trPr.append(OxmlElement('w:tblHeader'))

def format_all_tables_for_print(doc):
    print(f"Configurando {len(doc.tables)} tablas para impresión profesional (cantSplit y tblHeader)...")
    for t in doc.tables:
        for i, row in enumerate(t.rows):
            add_cant_split(row)
            if i == 0:
                add_tbl_header(row)

def update_headings_for_print(doc):
    print("Configurando encabezados con keep_with_next y saltos de página antes de capítulos principales...")
    for p in doc.paragraphs:
        style_name = p.style.name if p.style else ""
        text = p.text.strip()
        
        # Saltos de página antes de cada capítulo principal (1. Visión general, 2. Arquitectura, etc.)
        if style_name == 'Heading 1' or (text and any(text.startswith(f"{i}. ") for i in range(1, 19)) and 'Heading' in style_name):
            p.paragraph_format.page_break_before = True
            p.paragraph_format.keep_with_next = True
        elif style_name in ('Heading 2', 'Heading 3'):
            p.paragraph_format.keep_with_next = True

def add_run(p, text, bold=False, italic=False, color=None, font_size=10):
    r = p.add_run(text)
    r.bold = bold
    r.italic = italic
    r.font.name = 'Arial'
    r.font.size = Pt(font_size)
    if color:
        r.font.color.rgb = color
    return r

def main():
    if not os.path.exists(DOC_PATH):
        print(f"Error: No se encontró el archivo {DOC_PATH}")
        sys.exit(1)
        
    doc = docx.Document(DOC_PATH)
    print(f"Documento cargado. Párrafos: {len(doc.paragraphs)}, Tablas: {len(doc.tables)}")

    # Obtener referencias a estilos reales existentes en el documento
    h2_style = None
    h3_style = None
    normal_style = None
    for p in doc.paragraphs:
        if p.style and p.style.name == 'Heading 2' and h2_style is None:
            h2_style = p.style
        if p.style and p.style.name == 'Heading 3' and h3_style is None:
            h3_style = p.style
        if p.style and p.style.name == 'Normal' and normal_style is None:
            normal_style = p.style

    # 1. Localizar secciones donde insertar la nueva documentación técnica
    idx_44 = -1
    idx_10_sap = -1
    
    for i, p in enumerate(doc.paragraphs):
        if p.text.strip().startswith("4.4 Precio efectivo"):
            idx_44 = i
        elif p.text.strip() == "Resto de funciones de BigQueryAPI.gs":
            idx_10_sap = i

    print(f"Índices encontrados: 4.4 en {idx_44}, Resto BigQueryAPI en {idx_10_sap}")

    # Inserción en Sección 4: 4.3.1 Relación entre Dif ML y total_difference en SAP 3WM
    if idx_44 != -1:
        target_p = doc.paragraphs[idx_44]
        
        h2 = target_p.insert_paragraph_before("4.3.1 Diferencia Moneda Local (Dif ML) vs. total_difference en SAP 3WM (sap_report_3wm)")
        if h2_style:
            h2.style = h2_style
        h2.paragraph_format.keep_with_next = True
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Una de las dudas operacionales más frecuentes en Cuentas por Pagar es: ", False)
        add_run(p, "¿cada búsqueda de una factura u OC en la WebApp debe calzar exactamente con el total_difference reportado por la tabla sap_report_3wm de BigQuery?", True, True)
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "La respuesta es ", False)
        add_run(p, "NO NECESARIAMENTE", True, color=RGBColor(192, 0, 0))
        add_run(p, ". Existen cuatro razones técnicas y de negocio fundamentales por las cuales ambas cifras pueden diferir de manera legítima:", False)
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "1. Desfase Temporal y Latencia de Refresco (Batch vs. Tiempo Real): ", True)
        add_run(p, "La tabla sap_report_3wm se actualiza mediante un proceso batch diario nocturno (SLA 24h) tras el cierre contable del bot de SAP Fintech. Por el contrario, la WebApp consulta Axteroid en tiempo real (facturas y NCs emitidas hace minutos) y cruza con BigQuery dm_dmarts.purchase_orders_sku_level (refresco cada 4–6 h) y el fallback de origen (15–60 min). Si hubo entregas o documentos emitidos hoy, la WebApp ya los computa mientras que SAP 3WM aún no los registra.")
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "2. Alcance del Análisis (Factura Individual vs. OC Consolidada): ", True)
        add_run(p, "En sap_report_3wm, total_difference consolida toda la orden de compra con la totalidad de sus despachos y facturas históricas. En cambio, cuando el usuario selecciona una sola factura en el Paso 1 de la WebApp, el cálculo de Dif ML evalúa únicamente la porción recepcionada asignada a ese documento. Solo al ejecutar el cruce consolidado de la PO ('Cruzar todas las facturas de esta PO') se evalúa la orden completa.")
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "3. Tratamiento de Notas de Crédito (Descalce Neto vs. Bruto): ", True)
        add_run(p, "Si una orden tuvo un faltante de $500.000 CLP y el proveedor ya emitió una Nota de Crédito por dicho monto, la WebApp neta la NC en vivo mostrando Dif ML = $0 CLP (conforme). En sap_report_3wm, dependiendo del ciclo del clearing contable en SAP, total_difference puede continuar mostrando el descalce bruto previo a la compensación.")
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "4. Reglas Avanzadas de Auditoría SKU x SKU: ", True)
        add_run(p, "sap_report_3wm calcula diferencias globales de cabecera (total_invoice_associated_cost - total_po_amount). El motor CruceEngine de la WebApp aplica reglas profundas de línea: precio efectivo por descuentos, tolerancias comerciales en productos pesables (mermas de carne, cecinas y frutas/verduras de Agrosuper, Colun, Ariztía, etc.) y factores de empaque (caja vs. unidad), evitando reclamos inflados.")

        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Criterio de Coincidencia: ", True, color=RGBColor(5, 150, 105))
        add_run(p, "Ambas cifras deben coincidir (o diferir únicamente por redondeo de ±$1 CLP) cuando se trata de una orden de compra cerrada en días previos, con una única factura (relación 1:1), sin Notas de Crédito pendientes de compensar y sin productos pesables con tolerancia de merma.")

        target_p.insert_paragraph_before() # espacio en blanco

    # Inserción en Sección 10: Detalle de Query SQL y extracción de DIGITOS_OC
    for i, p in enumerate(doc.paragraphs):
        if p.text.strip() == "Resto de funciones de BigQueryAPI.gs":
            idx_10_sap = i
            break

    if idx_10_sap != -1:
        target_p = doc.paragraphs[idx_10_sap]
        
        h3 = target_p.insert_paragraph_before("Especificación Técnica de la Query SQL a sap_report_3wm")
        if h3_style:
            h3.style = h3_style
        h3.paragraph_format.keep_with_next = True
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "La consulta ejecutada en BigQuery por getSap3wmReportMassive() es la siguiente:", False)
        
        # Bloque de código SQL
        sql_lines = [
            "SELECT",
            "  company_code,",
            "  vendor_id,",
            "  todas_pos_relacionadas,",
            "  total_invoice_associated_cost,",
            "  total_po_amount,",
            "  total_difference,",
            "  documento_aforo,",
            "  monto_aforo,",
            "  status_aforo",
            "FROM `peya-datamarts-pro.dm_fintech.sap_report_3wm`",
            "WHERE company_code = '6202'",
            "  AND REGEXP_CONTAINS(CAST(todas_pos_relacionadas AS STRING), r'(^|\\D)(?:002)?0*(<DIGITOS_OC>)(\\D|$)')",
            "ORDER BY total_po_amount DESC;"
        ]
        p_sql = target_p.insert_paragraph_before()
        p_sql.paragraph_format.left_indent = Inches(0.4)
        for line in sql_lines:
            r = p_sql.add_run(line + "\n")
            r.font.name = "Consolas"
            r.font.size = Pt(8.5)
            r.font.color.rgb = RGBColor(15, 23, 42)

        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Origen y Construcción de <DIGITOS_OC>:", True, color=RGBColor(37, 99, 235))
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "El parámetro <DIGITOS_OC> proviene de la normalización rigurosa de las órdenes de compra consultadas, utilizando la función extraerPoBaseDigits(poStr). Los números de OC se obtienen desde: (a) el buscador web del usuario, (b) la etiqueta oficial <TpoDocRef>801</TpoDocRef> y <FolioRef> del XML de Axteroid, o (c) la cola periódica de AutonomousAgents.gs.")
        
        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Para evitar discrepancias causadas por formatos dispares de proveedores (como el prefijo '002' de Avícola El Toco o ceros a la izquierda en Agrosuper/Carozzi), normalizePo() y extraerPoBaseDigits() eliminan prefijos 'PO', 'OC', '002' y ceros sobrantes, dejando exclusivamente los 6 dígitos base limpios (ej: 'PO521257' -> '521257', '002529067' -> '529067'). Al consultar un lote masivo de OCs, los números se unen con '|' (ej: '521257|527477'), permitiendo escanear en una sola pasada todas las apariciones dentro del texto multilínea de todas_pos_relacionadas.")

        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Arquitectura Fail-Safe (No Bloqueante): ", True)
        add_run(p, "La consulta a sap_report_3wm se ejecuta dentro de un bloque try/catch seguro. Si la orden es del día y aún no figura en la tabla 3WM de finanzas, o si la consulta falla, el sistema NO se detiene: continúa la conciliación con las recepciones físicas de purchase_orders_sku_level y toma la política de aforo de la matriz de Google Sheets.")

        p = target_p.insert_paragraph_before()
        if normal_style: p.style = normal_style
        add_run(p, "Verificación de Frescura con 0 Bytes Escaneados: ", True)
        add_run(p, "La WebApp incluye una verificación inteligente sobre peya-datamarts-pro.dm_fintech.__TABLES__ que consulta TIMESTAMP_MILLIS(last_modified_time) y row_count. Esta comprobación tiene costo 0 de bytes facturados y permite invalidar la memoria caché automáticamente sólo cuando la tabla se refresca en BigQuery.")

        target_p.insert_paragraph_before()

    # 2. Configurar formato para impresión (Page Setup, CantSplit, TblHeader, Headings)
    format_all_tables_for_print(doc)
    update_headings_for_print(doc)

    # Configurar márgenes estándar de impresión en sección
    for s in doc.sections:
        s.top_margin = Inches(0.8)
        s.bottom_margin = Inches(0.8)
        s.left_margin = Inches(0.8)
        s.right_margin = Inches(0.8)
        s.page_width = Inches(8.27)  # A4 width
        s.page_height = Inches(11.69) # A4 height

    # Guardar documento actualizado
    doc.save(DOC_PATH)
    print(f"✅ Documento Word actualizado exitosamente para impresión en: {DOC_PATH}")

if __name__ == '__main__':
    main()
