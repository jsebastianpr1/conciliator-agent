"""
Script: generate_non_developer_manual.py
Genera la documentación ejecutiva y manual de usuario para audiencias NO técnicas
(Cuentas por Pagar, Finanzas, Category Managers, Bodega y Auditoría).
Produce dos formatos listos para imprimir:
1. Manual_Usuario_Operaciones_Agente_Conciliador.docx (Word con maquetación de impresión)
2. Manual_Usuario_Operaciones_Agente_Conciliador_Imprimir.html (HTML con @media print y botón de impresión a PDF)
"""

import os
import sys
import docx
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
import html

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCX_OUT = os.path.join(BASE_DIR, "Manual_Usuario_Operaciones_Agente_Conciliador.docx")
HTML_OUT = os.path.join(BASE_DIR, "Manual_Usuario_Operaciones_Agente_Conciliador_Imprimir.html")

def add_cant_split(row):
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn('w:cantSplit')) is None:
        trPr.append(OxmlElement('w:cantSplit'))

def add_tbl_header(row):
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn('w:tblHeader')) is None:
        trPr.append(OxmlElement('w:tblHeader'))

def set_cell_background(cell, hex_color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement('w:shd')
    shd.set(qn('w:val'), 'clear')
    shd.set(qn('w:color'), 'auto')
    shd.set(qn('w:fill'), hex_color)
    tcPr.append(shd)

def create_non_dev_docx():
    doc = docx.Document()
    
    # Configuración de página A4
    for s in doc.sections:
        s.top_margin = Inches(0.8)
        s.bottom_margin = Inches(0.8)
        s.left_margin = Inches(0.8)
        s.right_margin = Inches(0.8)
        s.page_width = Inches(8.27)
        s.page_height = Inches(11.69)
        
        # Header y Footer
        header_p = s.header.paragraphs[0]
        header_p.text = "Agente Conciliador · Sociedad 6202 · Manual Operativo para Finanzas y Cuentas por Pagar"
        header_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        for r in header_p.runs:
            r.font.name = "Arial"
            r.font.size = Pt(8.5)
            r.font.color.rgb = RGBColor(148, 163, 184)

        footer_p = s.footer.paragraphs[0]
        footer_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        f_run = footer_p.add_run("PedidosYa Dmarts Chile · Centro de Distribución CD 36")
        f_run.font.name = "Arial"
        f_run.font.size = Pt(8.5)
        f_run.font.color.rgb = RGBColor(148, 163, 184)

    # PORTADA
    p_badge = doc.add_paragraph()
    p_badge.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p_badge.add_run("GUÍA OPERACIONAL Y MANUAL DE USUARIO")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(11)
    r.font.color.rgb = RGBColor(255, 26, 83)

    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p_title.add_run("Agente Conciliador Dmarts Chile")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(26)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p_sub = doc.add_paragraph()
    p_sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p_sub.add_run("Conciliación 3-Way Matching entre Facturas DTE, Bodega y Órdenes de Compra SAP")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(13)
    r.font.color.rgb = RGBColor(37, 99, 235)

    p_desc = doc.add_paragraph()
    p_desc.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p_desc.add_run("Manual de negocio diseñado para analistas de Cuentas por Pagar (AP), Finanzas, Category Managers y Operaciones. Guía paso a paso para identificar diferencias, emitir reclamos por Nota de Crédito y descargar la planilla oficial de pago.")
    r.font.name = "Arial"
    r.font.size = Pt(10)
    r.font.color.rgb = RGBColor(71, 85, 105)

    doc.add_paragraph() # espacio

    # Cuadro resumen de portada
    tbl_meta = doc.add_table(rows=4, cols=2)
    tbl_meta.alignment = WD_TABLE_ALIGNMENT.CENTER
    meta_data = [
        ("Entidad Legal / Sociedad SAP:", "Sociedad 6202 (Delivery Hero Stores Chile SpA - RUT 77.125.361-K)"),
        ("Centro de Distribución:", "CD 36 Chile (CH_36_CD_Chile)"),
        ("Audiencia Principal:", "Cuentas por Pagar (AP), Finanzas, Compras (CMs) y Bodega"),
        ("Objetivo del Sistema:", "Recupero inmediato de liquidez por mercadería no entregada y sobreprecios")
    ]
    for row_idx, (k, v) in enumerate(meta_data):
        r_row = tbl_meta.rows[row_idx]
        add_cant_split(r_row)
        c0 = r_row.cells[0]
        c1 = r_row.cells[1]
        c0.text = k
        c1.text = v
        for p in c0.paragraphs:
            p.runs[0].bold = True
            p.runs[0].font.size = Pt(9.5)
            p.runs[0].font.name = "Arial"
        for p in c1.paragraphs:
            p.runs[0].font.size = Pt(9.5)
            p.runs[0].font.name = "Arial"
        set_cell_background(c0, "F8FAFC")
        set_cell_background(c1, "FFFFFF")

    doc.add_page_break()

    # ÍNDICE GENERAL
    p = doc.add_paragraph()
    r = p.add_run("Contenido del Manual")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    toc_items = [
        "1. ¿Qué es el Agente Conciliador y por qué es importante?",
        "2. El Proceso de 3-Way Matching (3WM) Explicado Fácil",
        "3. Guía Paso a Paso para el Analista (Paso 1 y Paso 2)",
        "4. Cómo Interpretar los Resultados y Veredictos Financieros",
        "5. Preguntas Frecuentes de Finanzas (Dif ML vs. SAP 3WM, Notas de Crédito)",
        "6. Casos Especiales por Proveedor (Pesables, Lista Blanca y Empaques)",
        "7. Cómo Generar y Entregar la Planilla Oficial de Cuentas por Pagar",
        "8. Directorio de Contacto de Category Managers y Proveedores"
    ]
    for item in toc_items:
        p_item = doc.add_paragraph()
        r_item = p_item.add_run(item)
        r_item.font.name = "Arial"
        r_item.font.size = Pt(10)
        p_item.paragraph_format.space_after = Pt(4)

    doc.add_page_break()

    # CAPÍTULO 1
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("1. ¿Qué es el Agente Conciliador y por qué es importante?")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("El Agente Conciliador es la herramienta oficial de Dmarts Chile diseñada para erradicar las planillas manuales en Excel y automatizar la revisión de facturas antes de autorizar cualquier pago a proveedores.")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    p = doc.add_paragraph()
    r = p.add_run("Antes de esta aplicación (El Problema 'As-Is'):")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(10.5)

    bullets_before = [
        "Conciliar una orden de compra grande (como Carozzi, Nestlé o CCU) requería revisar a mano hasta 40 o 50 facturas contra recepciones de bodega.",
        "El proceso tardaba entre 2 y 3 días de trabajo manual de un analista por cada orden.",
        "Existía fuga de liquidez: facturas que se pagaban por el total sin advertir que faltaban cajas o que el proveedor había cobrado un precio unitario mayor al acordado.",
        "Dificultad para justificar y cobrar oportunamente las Notas de Crédito ante el proveedor."
    ]
    for b in bullets_before:
        bp = doc.add_paragraph(style='List Bullet')
        r = bp.add_run(b)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)

    p = doc.add_paragraph()
    r = p.add_run("Con el Agente Conciliador (La Solución 'To-Be'):")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(10.5)

    bullets_after = [
        "El cruce completo se realiza en menos de 30 segundos de forma 100% automatizada.",
        "Auditoría línea por línea (SKU por SKU): compara exactamente lo cobrado contra lo ingresado físicamente en la bodega.",
        "Calcula en el acto el monto exacto a reclamar al proveedor mediante Nota de Crédito (NC).",
        "Genera en 1 solo clic la Planilla Oficial de Cuentas por Pagar (Excel .xlsx con 17 columnas y fórmulas oficiales) lista para enviar al proveedor."
    ]
    for b in bullets_after:
        bp = doc.add_paragraph(style='List Bullet')
        r = bp.add_run(b)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)

    # CAPÍTULO 2
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("2. El Proceso de 3-Way Matching (3WM) Explicado Fácil")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("En finanzas y retail, el término '3-Way Matching' (o Triple Cuadratura) significa que para pagar una factura de manera legal y segura, deben coincidir perfectamente 3 fuentes de información:")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    tbl_3wm = doc.add_table(rows=4, cols=3)
    tbl_3wm.alignment = WD_TABLE_ALIGNMENT.CENTER
    headers = ["Fuente de Verdad", "¿Dónde se origina?", "¿Qué valida el Agente Conciliador?"]
    for i, h in enumerate(headers):
        cell = tbl_3wm.rows[0].cells[i]
        cell.text = h
        set_cell_background(cell, "0F172A")
        cell.paragraphs[0].runs[0].bold = True
        cell.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
        cell.paragraphs[0].runs[0].font.size = Pt(9.5)
        cell.paragraphs[0].runs[0].font.name = "Arial"

    rows_3wm = [
        ("1. Factura Electrónica (DTE)", "Axteroid API (SII)", "Lo que el proveedor nos está cobrando legalmente: cantidad facturada, precio unitario de lista, descuentos y RUT."),
        ("2. Recepción Física de Bodega", "BigQuery (WMS Bodega)", "Lo que realmente ingresó por el andén del CD 36: unidades físicas contadas y pesadas por el equipo de bodega."),
        ("3. Orden de Compra (OC)", "SAP Sociedad 6202", "Lo que el Category Manager pactó formalmente con el proveedor: costo unitario autorizado, condiciones comerciales y aforo.")
    ]
    for row_idx, data in enumerate(rows_3wm):
        r_row = tbl_3wm.rows[row_idx + 1]
        add_cant_split(r_row)
        for c_idx, val in enumerate(data):
            c = r_row.cells[c_idx]
            c.text = val
            c.paragraphs[0].runs[0].font.size = Pt(9)
            c.paragraphs[0].runs[0].font.name = "Arial"
            if row_idx % 2 == 1:
                set_cell_background(c, "F8FAFC")

    # CAPÍTULO 3
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("3. Guía Paso a Paso para el Analista")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("La aplicación cuenta con un Asistente Guiado de 2 Pasos que hace el trabajo complejo por ti.")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    p = doc.add_paragraph()
    r = p.add_run("PASO 1: Elegir Factura u Orden de Compra")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(12)
    r.font.color.rgb = RGBColor(37, 99, 235)

    paso1_steps = [
        "1. Usa el Buscador Universal: Puedes escribir el número de la OC (ej: 521534), el folio de la factura (ej: 105275609), o el nombre del proveedor (ej: Carozzi, Bimbo, CCU).",
        "2. Si buscas por Orden de Compra: La aplicación agrupará de inmediato todas las facturas y notas de crédito de esa orden en una tarjeta resumen.",
        "3. Revisa los 4 números clave:",
        "   • Monto Referencia OC: Valor total que se está auditando.",
        "   • Total Recepcionado en Bodega: El valor neto de lo que realmente llegó al CD 36.",
        "   • Total Facturado: Lo cobrado por el proveedor.",
        "   • Diferencia en Moneda Local (Dif ML): El resultado preliminar (Facturado menos Recepcionado). Si está en rojo, hay dinero que cobrar.",
        "4. Elige cómo conciliar: Haz clic en una factura específica de la tabla o presiona 'Cruzar todas las facturas de esta PO (consolidado)' para auditar la orden completa de una sola vez."
    ]
    for s in paso1_steps:
        p_s = doc.add_paragraph()
        r = p_s.add_run(s)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)

    doc.add_paragraph()

    p = doc.add_paragraph()
    r = p.add_run("PASO 2: Revisión de la Orden y Auditoría SKU x SKU")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(12)
    r.font.color.rgb = RGBColor(37, 99, 235)

    paso2_steps = [
        "1. Asociación Automática: El sistema enlaza la factura con su OC sin que tengas que buscarla manualmente.",
        "2. Revisión de Aforo: Verás un banner informativo que te indica si el proveedor está en 'Lista Blanca' (No Aforado) o si tiene retenciones comerciales pactadas, junto con el nombre del Category Manager responsable.",
        "3. Cálculo Inmediato: Las diferencias se calculan solas al entrar. Más abajo verás el Veredicto Financiero y la tabla completa línea por línea."
    ]
    for s in paso2_steps:
        p_s = doc.add_paragraph()
        r = p_s.add_run(s)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)

    # CAPÍTULO 4
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("4. Cómo Interpretar los Resultados y Veredictos")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("En la parte inferior del Paso 2, el sistema entrega un dictamen financiero claro y clasifica el origen de cada peso de diferencia:")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    tbl_diag = doc.add_table(rows=5, cols=3)
    tbl_diag.alignment = WD_TABLE_ALIGNMENT.CENTER
    diag_headers = ["Tipo de Diagnóstico", "¿Qué significa en la práctica?", "Acción de Cuentas por Pagar"]
    for i, h in enumerate(diag_headers):
        cell = tbl_diag.rows[0].cells[i]
        cell.text = h
        set_cell_background(cell, "0F172A")
        cell.paragraphs[0].runs[0].bold = True
        cell.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
        cell.paragraphs[0].runs[0].font.size = Pt(9.5)

    diag_rows = [
        ("Faltante Físico (Δ Cantidad)", "El proveedor cobró 100 unidades pero a la bodega solo llegaron 80.", "Se reclama Nota de Crédito por las 20 unidades no entregadas valorizadas al costo pactado."),
        ("Sobreprecio (Δ Precio / PPV)", "El costo acordado en la OC era $1.000, pero la factura cobró $1.050.", "Se reclama Nota de Crédito por los $50 de sobreprecio por cada unidad recibida."),
        ("Ítem No en OC", "El proveedor cobró un producto que no figuraba en la orden de compra autorizada.", "Rechazo comercial total de esa línea. Se exige Nota de Crédito por el 100% del monto."),
        ("Calce Conforme", "Cantidades y precios coinciden perfectamente dentro de la tolerancia de $1 CLP.", "Aprobado para pago formal sin observaciones.")
    ]
    for row_idx, data in enumerate(diag_rows):
        r_row = tbl_diag.rows[row_idx + 1]
        add_cant_split(r_row)
        for c_idx, val in enumerate(data):
            c = r_row.cells[c_idx]
            c.text = val
            c.paragraphs[0].runs[0].font.size = Pt(9)
            if c_idx == 0:
                c.paragraphs[0].runs[0].bold = True
            if row_idx % 2 == 1:
                set_cell_background(c, "F8FAFC")

    # CAPÍTULO 5
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("5. Preguntas Frecuentes de Finanzas (FAQ)")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    faqs = [
        ("¿Qué es exactamente la Diferencia en Moneda Local (Dif ML)?",
         "Es el monto neto en pesos chilenos (CLP) que no está respaldado por mercadería física en bodega. Matemáticamente es: (Monto Facturado Comparable) − (Monto Recepcionado en Bodega). Si Dif ML es mayor a cero, existe un descalce y es el monto exacto que se debe exigir en Nota de Crédito."),

        ("¿Por qué mi búsqueda en la WebApp no siempre es igual a la tabla histórica de SAP 3WM?",
         "Es completamente normal y responde a 3 motivos operacionales:\n"
         "1. Desfase de Tiempo: La WebApp consulta facturas en tiempo real emitidas hace minutos. La tabla de SAP Fintech es un informe que corre de noche (batch 24h). Si hubo entregas o facturas hoy, la WebApp ya las sabe, pero SAP aún no.\n"
         "2. Alcance: Si estás viendo una sola factura en la WebApp, el cálculo es solo de esa entrega. La tabla de SAP siempre muestra el total de la orden completa.\n"
         "3. Notas de Crédito: Si el proveedor ya envió la Nota de Crédito, la WebApp la descuenta en vivo mostrando $0 descalce. En SAP, la compensación contable puede tardar unos días en reflejarse."),

        ("¿Cómo afectan las Notas de Crédito al cálculo?",
         "El sistema lee el código legal de la Nota de Crédito del SII:\n"
         "• Código 1 (Anula Factura): La factura original queda neutralizada al 100% y no suma en los pagos.\n"
         "• Código 3 (Descuento o Devolución): Descuenta directamente del monto a pagar, rebajando el descalce."),

        ("¿Qué diferencia hay entre Descalce Neto y Descalce Bruto?",
         "• Descalce Neto (Oficial para Pago): Considera las facturas menos las Notas de Crédito ya emitidas. Es el valor real pendiente de pago o reclamo.\n"
         "• Descalce Bruto (Preliminar de Bodega): Muestra la diferencia física pura antes de aplicar Notas de Crédito. Sirve para saber cuánto faltó originalmente en la entrega.")
    ]
    for q, a in faqs:
        pq = doc.add_paragraph()
        r = pq.add_run("• " + q)
        r.bold = True
        r.font.name = "Arial"
        r.font.size = Pt(10.5)
        r.font.color.rgb = RGBColor(37, 99, 235)

        pa = doc.add_paragraph()
        r = pa.add_run(a)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)
        pa.paragraph_format.space_after = Pt(8)

    # CAPÍTULO 6
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("6. Casos Especiales por Proveedor")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    casos = [
        ("1. Productos Pesables (Carnes, Cecinas, Lácteos, Frutas y Verduras)",
         "Proveedores como Agrosuper, Colun, Ariztía, PF, CIAL y Exofrut despachan mercadería por kilogramos. Debido a la evaporación natural o mermas de pesaje en bodega, el sistema cuenta con bandas de tolerancia comercial. Una mínima variación en gramos NO genera reclamo falso."),

        ("2. Proveedores No Aforados (Lista Blanca)",
         "Por solicitud comercial, grandes proveedores (ej: Nestlé, Carozzi, Ideal, CCU) no se cuentan ítem por ítem en el andén de descarga para no demorar los camiones. El Agente Conciliador es el encargado de hacer la auditoría retroactiva SKU por SKU para detectar faltantes antes de pagar."),

        ("3. Factores de Empaque (Cajas vs. Unidades)",
         "A veces la factura dice '10 cajas' y la orden en SAP dice '120 unidades'. La aplicación analiza matemáticamente las cantidades y precios unitarios para homologar las unidades y no emitir un reclamo absurdo de sobreprecio.")
    ]
    for tit, desc in casos:
        pt = doc.add_paragraph()
        r = pt.add_run(tit)
        r.bold = True
        r.font.name = "Arial"
        r.font.size = Pt(11)
        r.font.color.rgb = RGBColor(15, 23, 42)

        pd = doc.add_paragraph()
        r = pd.add_run(desc)
        r.font.name = "Arial"
        r.font.size = Pt(9.5)
        pd.paragraph_format.space_after = Pt(8)

    # CAPÍTULO 7
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("7. Cómo Generar y Entregar la Planilla Oficial de Cuentas por Pagar")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("Al finalizar la conciliación en el Paso 2, tienes tres opciones para respaldar y compartir los resultados:")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    options = [
        ("📥 Descargar Excel PO Completa (.xlsx):", "Descarga de inmediato a tu computador la planilla oficial de finanzas. Contiene la Tarjeta de Control (A1:E3), el cálculo de aforo y las 17 columnas oficiales con formato condicional (verde para calces y rojo para diferencias)."),
        ("📋 Exportar Solo Descalces (.xlsx):", "Genera un archivo liviano que incluye EXCLUSIVAMENTE los productos con faltante o sobreprecio. Este es el archivo recomendado para adjuntar al correo de reclamo formal ante el proveedor."),
        ("🌐 Abrir en Google Sheets:", "Crea una hoja de cálculo nativa directamente en Google Drive de PedidosYa, con permisos automáticos para compartir con el Category Manager o el equipo de tesorería.")
    ]
    for opt, desc in options:
        po = doc.add_paragraph()
        r = po.add_run(opt + " ")
        r.bold = True
        r.font.name = "Arial"
        r.font.size = Pt(10)
        r.font.color.rgb = RGBColor(5, 150, 105)

        r2 = po.add_run(desc)
        r2.font.name = "Arial"
        r2.font.size = Pt(9.5)
        po.paragraph_format.space_after = Pt(6)

    # CAPÍTULO 8
    p = doc.add_paragraph()
    p.paragraph_format.page_break_before = True
    r = p.add_run("8. Directorio de Category Managers y Proveedores")
    r.bold = True
    r.font.name = "Arial"
    r.font.size = Pt(16)
    r.font.color.rgb = RGBColor(15, 23, 42)

    p = doc.add_paragraph()
    r = p.add_run("Si una diferencia requiere escalamiento comercial o negociación directa, consulta el responsable según la categoría:")
    r.font.name = "Arial"
    r.font.size = Pt(10)

    tbl_cm = doc.add_table(rows=9, cols=3)
    tbl_cm.alignment = WD_TABLE_ALIGNMENT.CENTER
    cm_headers = ["Category Manager", "Categorías Comerciales", "Principales Proveedores"]
    for i, h in enumerate(cm_headers):
        cell = tbl_cm.rows[0].cells[i]
        cell.text = h
        set_cell_background(cell, "0F172A")
        cell.paragraphs[0].runs[0].bold = True
        cell.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
        cell.paragraphs[0].runs[0].font.size = Pt(9.5)

    cms_data = [
        ("Constanza Urra", "Snacks, Panadería, Desayuno, Huevos", "Nestlé Chile, Ideal (Grupo Bimbo), Evercrisp (PepsiCo), El Toco, Proa, ICB."),
        ("Javiera Rogers", "Bebidas, Cervezas, Líquidos, Abarrotes", "Coca-Cola Embonor, Embotelladora Andina, Comercial CCU, Dysa, Tresmontes."),
        ("Daniela Reyes", "Galletas, Pastas, Chocolates, Confites", "Empresas Carozzi, Costa, Ambrosoli, Vivo."),
        ("Maria Paz Devés", "Carnes, Frescos, Cecinas, Lácteos, Congelados", "Agrosuper, CIAL (San Jorge/Winter), Colun, Santa Elena, Embrio, PF, Ariztía, Minuto Verde, Watt's."),
        ("Daniela Catilao", "Panadería Congelada, Frutas y Verduras, Granel", "Bredenmaster, JJ & Alimentos, Exofrut, Bambus, Punto Azul."),
        ("Nicolas Lopez", "Higiene, Limpieza del Hogar, Cuidado Personal", "Softys (CMPC), Promerco."),
        ("Joaquin Mardones", "Non-Food, Belleza, Cuidado Personal", "Procter & Gamble (P&G)."),
        ("Francisco Alvarez", "Carnes Premium, Cortes Especiales", "Los Cabros Asociados.")
    ]
    for row_idx, data in enumerate(cms_data):
        r_row = tbl_cm.rows[row_idx + 1]
        add_cant_split(r_row)
        for c_idx, val in enumerate(data):
            c = r_row.cells[c_idx]
            c.text = val
            c.paragraphs[0].runs[0].font.size = Pt(9)
            if c_idx == 0:
                c.paragraphs[0].runs[0].bold = True
            if row_idx % 2 == 1:
                set_cell_background(c, "F8FAFC")

    doc.save(DOCX_OUT)
    print(f"✅ Manual Word no técnico generado en: {DOCX_OUT}")

def create_non_dev_html():
    html_content = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Manual Operacional · Agente Conciliador Dmarts Chile (Para Finanzas y Compras)</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
  <style>
    :root {{
      --peya-red: #FF1A53;
      --peya-dark: #0F172A;
      --peya-slate: #334155;
      --peya-light: #F8FAFC;
      --peya-border: #E2E8F0;
      --peya-blue: #2563EB;
      --peya-emerald: #059669;
      --peya-amber: #D97706;
    }}

    * {{ box-sizing: border-box; }}

    body {{
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #1E293B;
      background: #F1F5F9;
      margin: 0;
      padding: 0;
      font-size: 13.5px;
      line-height: 1.6;
    }}

    .screen-header {{
      background: #0F172A;
      color: #FFFFFF;
      padding: 16px 28px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 1000;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    }}

    .btn-print {{
      background: linear-gradient(135deg, #FF1A53 0%, #E11D48 100%);
      color: white;
      border: none;
      padding: 10px 22px;
      border-radius: 8px;
      font-weight: 700;
      font-size: 14px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      box-shadow: 0 2px 8px rgba(255, 26, 83, 0.4);
      transition: all 0.2s ease;
    }}

    .btn-print:hover {{
      transform: translateY(-1px);
      box-shadow: 0 4px 14px rgba(255, 26, 83, 0.6);
    }}

    .container {{
      max-width: 900px;
      margin: 30px auto;
      background: #FFFFFF;
      padding: 50px 65px;
      box-shadow: 0 8px 30px rgba(0,0,0,0.06);
      border-radius: 12px;
    }}

    /* PORTADA */
    .cover {{
      text-align: center;
      padding: 40px 10px 50px 10px;
      border-bottom: 2px solid var(--peya-border);
      margin-bottom: 35px;
    }}

    .badge-tag {{
      display: inline-block;
      background: #FFF1F4;
      color: var(--peya-red);
      padding: 6px 16px;
      border-radius: 20px;
      font-size: 11.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 14px;
    }}

    .cover h1 {{
      font-size: 32px;
      font-weight: 800;
      color: var(--peya-dark);
      margin: 0 0 10px 0;
      line-height: 1.2;
    }}

    .cover-sub {{
      font-size: 16px;
      color: var(--peya-blue);
      font-weight: 700;
      margin: 0 0 18px 0;
    }}

    .cover-p {{
      font-size: 13.5px;
      color: var(--peya-slate);
      max-width: 680px;
      margin: 0 auto 25px auto;
    }}

    .meta-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
      background: #F8FAFC;
      border: 1px solid var(--peya-border);
      border-radius: 10px;
      padding: 16px 20px;
      text-align: left;
      font-size: 12.5px;
    }}

    .meta-item strong {{
      color: var(--peya-dark);
    }}

    /* CAPÍTULOS */
    h2.chap-title {{
      font-size: 20px;
      font-weight: 800;
      color: var(--peya-dark);
      border-bottom: 2px solid var(--peya-red);
      padding-bottom: 8px;
      margin-top: 40px;
      margin-bottom: 18px;
    }}

    h3.sub-title {{
      font-size: 15px;
      font-weight: 700;
      color: var(--peya-blue);
      margin-top: 24px;
      margin-bottom: 10px;
    }}

    p {{
      margin: 0 0 12px 0;
      text-align: justify;
    }}

    .card-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px;
      margin: 20px 0;
    }}

    .card {{
      background: #F8FAFC;
      border: 1px solid var(--peya-border);
      border-radius: 10px;
      padding: 18px;
    }}

    .card.danger {{
      background: #FFF1F4;
      border-color: #FECDD3;
    }}

    .card.success {{
      background: #ECFDF5;
      border-color: #A7F3D0;
    }}

    .card-title {{
      font-weight: 800;
      font-size: 14px;
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      gap: 8px;
    }}

    .card.danger .card-title {{ color: var(--peya-red); }}
    .card.success .card-title {{ color: var(--peya-emerald); }}

    /* TABLAS */
    table.data-table {{
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0;
      font-size: 12px;
    }}

    table.data-table th {{
      background: #0F172A;
      color: #FFFFFF;
      font-weight: 700;
      text-align: left;
      padding: 10px 12px;
      border: 1px solid #334155;
    }}

    table.data-table td {{
      padding: 9px 12px;
      border: 1px solid var(--peya-border);
      vertical-align: top;
    }}

    table.data-table tr:nth-child(even) td {{
      background: #F8FAFC;
    }}

    .callout {{
      background: #EFF6FF;
      border-left: 4px solid var(--peya-blue);
      padding: 14px 18px;
      border-radius: 0 8px 8px 0;
      margin: 16px 0;
      font-size: 13px;
    }}

    .callout.warning {{
      background: #FFFBEB;
      border-left-color: var(--peya-amber);
    }}

    .callout.success {{
      background: #ECFDF5;
      border-left-color: var(--peya-emerald);
    }}

    .font-mono {{
      font-family: 'JetBrains Mono', monospace;
    }}

    /* REGLAS EXCLUSIVAS DE IMPRESIÓN */
    @media print {{
      @page {{
        size: A4 portrait;
        margin: 16mm 14mm 16mm 14mm;
      }}

      body {{
        background: #FFFFFF !important;
        font-size: 10.5pt !important;
        color: #000000 !important;
      }}

      .screen-header {{
        display: none !important;
      }}

      .container {{
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }}

      h2.chap-title {{
        page-break-before: always !important;
        break-before: page !important;
        margin-top: 0 !important;
        padding-top: 10pt !important;
        font-size: 16pt !important;
      }}

      .cover {{
        page-break-after: always !important;
        break-after: page !important;
        padding-top: 100pt !important;
        padding-bottom: 60pt !important;
        border-bottom: none !important;
      }}

      table.data-table {{
        page-break-inside: auto !important;
        font-size: 9.5pt !important;
      }}

      tr {{
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }}

      thead {{
        display: table-header-group !important;
      }}

      .card-grid {{
        page-break-inside: avoid !important;
      }}
    }}
  </style>
</head>
<body>

  <div class="screen-header">
    <div style="display:flex; align-items:center; gap:12px;">
      <span style="font-size:24px;">⚡</span>
      <div>
        <div style="font-weight:800; font-size:15px;">MANUAL OPERATIVO AGENTE CONCILIADOR DMARTS CHILE</div>
        <div style="font-size:12px; color:#94A3B8;">Guía Oficial para Finanzas, Cuentas por Pagar (AP), Category Managers y Bodega</div>
      </div>
    </div>
    <div style="display:flex; gap:10px; align-items:center;">
      <span style="font-size:12px; color:#94A3B8;">Presiona Ctrl + P o:</span>
      <button class="btn-print" onclick="window.print()">
        🖨️ Imprimir / Guardar como PDF
      </button>
    </div>
  </div>

  <main class="container">

    <!-- PORTADA -->
    <div class="cover">
      <div class="badge-tag">Guía Operacional y Manual de Usuario</div>
      <h1>Agente Conciliador Dmarts Chile</h1>
      <div class="cover-sub">Conciliación 3-Way Matching entre Facturas DTE, Bodega y Órdenes de Compra SAP</div>
      <div class="cover-p">
        Manual de negocio diseñado para analistas de Cuentas por Pagar (AP), Finanzas, Category Managers y Operaciones.
        Guía paso a paso para identificar diferencias, emitir reclamos por Nota de Crédito y descargar la planilla oficial de pago.
      </div>

      <div class="meta-grid">
        <div class="meta-item"><strong>Entidad Legal / Sociedad SAP:</strong> Sociedad 6202 (Delivery Hero Stores Chile SpA)</div>
        <div class="meta-item"><strong>Centro de Distribución:</strong> CD 36 Chile (CH_36_CD_Chile)</div>
        <div class="meta-item"><strong>Audiencia Principal:</strong> Cuentas por Pagar (AP), Finanzas y Category Managers</div>
        <div class="meta-item"><strong>Objetivo del Sistema:</strong> Recupero de liquidez por mercadería no recibida y sobreprecios</div>
      </div>
    </div>

    <!-- CONTENIDO -->

    <h2 class="chap-title">1. ¿Qué es el Agente Conciliador y por qué es importante?</h2>
    <p>
      El <strong>Agente Conciliador</strong> es la plataforma oficial de Dmarts Chile creada para reemplazar las revisiones manuales en Excel
      por una auditoría automática e inmediata antes de autorizar el pago de cualquier factura a proveedores.
    </p>

    <div class="card-grid">
      <div class="card danger">
        <div class="card-title">❌ Antes (Proceso Manual As-Is)</div>
        <ul style="margin:0; padding-left:18px; font-size:12.5px;">
          <li>Revisar a mano hasta 50 facturas por cada orden de compra.</li>
          <li>Demoras de <strong>2 a 3 días</strong> de trabajo por orden.</li>
          <li>Fuga de dinero por cajas no entregadas o precios inflados.</li>
          <li>Dificultad y retraso para cobrar Notas de Crédito.</li>
        </ul>
      </div>
      <div class="card success">
        <div class="card-title">✅ Ahora (Agente Conciliador To-Be)</div>
        <ul style="margin:0; padding-left:18px; font-size:12.5px;">
          <li>Conciliación completa en <strong>menos de 30 segundos</strong>.</li>
          <li>Auditoría SKU x SKU (línea por línea).</li>
          <li>Cálculo exacto del monto a reclamar en Nota de Crédito (NC).</li>
          <li>Planilla Excel (.xlsx) oficial lista para entregar al proveedor.</li>
        </ul>
      </div>
    </div>

    <h2 class="chap-title">2. El Proceso de 3-Way Matching (3WM) Explicado Fácil</h2>
    <p>
      Para autorizar el pago a un proveedor de forma transparente y sin pérdidas, la empresa exige que coincidan perfectamente <strong>tres documentos clave</strong>:
    </p>

    <table class="data-table">
      <thead>
        <tr>
          <th>Fuente de Información</th>
          <th>¿De dónde proviene?</th>
          <th>¿Qué revisa el sistema?</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>1. Factura Electrónica (DTE)</strong></td>
          <td>Axteroid API (SII)</td>
          <td>Lo que el proveedor nos cobra: cantidades, precio unitario de lista, descuentos y RUT emisor.</td>
        </tr>
        <tr>
          <td><strong>2. Recepción Física de Bodega</strong></td>
          <td>BigQuery (WMS CD 36)</td>
          <td>Lo que realmente llegó físicamente al andén: unidades contadas o pesadas por el equipo de bodega.</td>
        </tr>
        <tr>
          <td><strong>3. Orden de Compra (OC)</strong></td>
          <td>SAP Sociedad 6202</td>
          <td>Lo que el Category Manager pactó con el proveedor: costo unitario autorizado y condiciones de aforo.</td>
        </tr>
      </tbody>
    </table>

    <h2 class="chap-title">3. Guía Paso a Paso para el Analista</h2>
    <p>La aplicación cuenta con un Asistente Guiado de <strong>2 Pasos</strong>:</p>

    <h3 class="sub-title">PASO 1: Elegir Factura u Orden de Compra</h3>
    <ul>
      <li><strong>Buscador Universal:</strong> Puedes buscar por número de OC (ej: <code>521534</code>), folio de factura (ej: <code>105275609</code>), o nombre del proveedor (ej: <em>Carozzi</em>, <em>Bimbo</em>, <em>CCU</em>).</li>
      <li><strong>Si buscas por Orden de Compra:</strong> El sistema agrupa de inmediato todas las facturas y notas de crédito de esa orden en una tarjeta resumen.</li>
      <li>
        <strong>Las 4 cifras clave:</strong>
        <ul>
          <li><strong>Monto Referencia OC:</strong> Total facturado comparable bajo auditoría.</li>
          <li><strong>Total Recepcionado en Bodega:</strong> El valor de lo que físicamente ingresó al CD 36.</li>
          <li><strong>Total Facturado:</strong> El total cobrado en las facturas.</li>
          <li><strong>Diferencia en Moneda Local (Dif ML):</strong> Si figura en rojo, existe un descalce y es dinero que se debe recuperar.</li>
        </ul>
      </li>
      <li><strong>Cómo proceder:</strong> Haz clic en una factura individual o presiona el botón azul <em>"Cruzar todas las facturas de esta PO (consolidado)"</em>.</li>
    </ul>

    <h3 class="sub-title">PASO 2: Asociación de la Orden y Auditoría SKU x SKU</h3>
    <ul>
      <li><strong>Asociación Automática:</strong> El sistema enlaza la OC sin necesidad de buscarla manualmente.</li>
      <li><strong>Revisión de Aforo:</strong> Indica si el proveedor está en <em>Lista Blanca</em> (No Aforado) o si tiene retenciones de bodega, mostrando el Category Manager a cargo.</li>
      <li><strong>Cálculo Inmediato:</strong> Más abajo aparece el veredicto financiero y la tabla completa producto por producto.</li>
    </ul>

    <h2 class="chap-title">4. Cómo Interpretar los Resultados y Veredictos</h2>
    <p>En el resultado de la auditoría, cada producto recibe un dictamen comercial claro:</p>

    <table class="data-table">
      <thead>
        <tr>
          <th>Diagnóstico</th>
          <th>¿Qué significa en la práctica?</th>
          <th>Acción requerida por Cuentas por Pagar</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong style="color:var(--peya-red);">Faltante Físico (Δ Cantidad)</strong></td>
          <td>El proveedor cobró 100 unidades pero a bodega llegaron 80.</td>
          <td>Se exige Nota de Crédito por las 20 unidades faltantes al costo pactado en la OC.</td>
        </tr>
        <tr>
          <td><strong style="color:var(--peya-amber);">Sobreprecio (Δ Precio / PPV)</strong></td>
          <td>El costo acordado era $1.000, pero la factura cobró $1.050.</td>
          <td>Se exige Nota de Crédito por los $50 cobrados en exceso por cada unidad recibida.</td>
        </tr>
        <tr>
          <td><strong style="color:#64748B;">Ítem No en OC</strong></td>
          <td>El proveedor cobró un producto no autorizado en la orden.</td>
          <td>Rechazo comercial completo: se exige Nota de Crédito por el 100% de la línea.</td>
        </tr>
        <tr>
          <td><strong style="color:var(--peya-emerald);">Calce Conforme</strong></td>
          <td>Cantidades y precios coinciden dentro de la tolerancia de $1 CLP.</td>
          <td>Aprobado para pago formal sin observaciones.</td>
        </tr>
      </tbody>
    </table>

    <h2 class="chap-title">5. Preguntas Frecuentes de Finanzas (FAQ)</h2>
    
    <div class="callout">
      <strong>¿Qué es la Diferencia en Moneda Local (Dif ML)?</strong><br>
      Es el monto neto en pesos chilenos ($ CLP) que no está respaldado por mercadería en bodega. 
      Fórmula: <code>(Monto Facturado Comparable) − (Monto Recepcionado Bodega)</code>. 
      Si Dif ML es mayor a cero, es exactamente el valor a exigir en Nota de Crédito.
    </div>

    <div class="callout warning">
      <strong>¿Por qué mi búsqueda en vivo puede no ser igual a la tabla histórica de SAP 3WM?</strong><br>
      Es completamente normal por 3 razones operacionales:
      <ol style="margin:6px 0 0 0; padding-left:20px;">
        <li><strong>Desfase de Tiempo:</strong> La WebApp ve facturas de hoy en tiempo real (emitidas hace minutos). La tabla de SAP Fintech corre en un batch nocturno de 24 horas.</li>
        <li><strong>Alcance:</strong> Si ves una sola factura en la WebApp, el cálculo es solo de esa entrega. La tabla de SAP siempre evalúa la orden completa.</li>
        <li><strong>Notas de Crédito:</strong> Si el proveedor ya emitió la NC, la WebApp la descuenta en vivo mostrando $0 descalce. En SAP, la compensación contable puede demorar unos días en procesarse.</li>
      </ol>
    </div>

    <div class="callout success">
      <strong>¿Qué diferencia hay entre Descalce Neto y Descalce Bruto?</strong><br>
      • <strong>Descalce Neto (Oficial para Pago):</strong> Considera las facturas menos las Notas de Crédito ya emitidas. Es la cifra real para pagar o reclamar.<br>
      • <strong>Descalce Bruto (Preliminar de Bodega):</strong> Muestra la diferencia física pura antes de aplicar Notas de Crédito.
    </div>

    <h2 class="chap-title">6. Casos Especiales por Proveedor</h2>
    <ul>
      <li><strong>1. Productos Pesables (Carnes, Cecinas, Lácteos, Frutas y Verduras):</strong> Proveedores como <em>Agrosuper</em>, <em>Colun</em>, <em>Ariztía</em>, <em>PF</em> y <em>Exofrut</em> despachan por kilos. El sistema aplica tolerancias comerciales por mermas naturales de pesaje, evitando reclamos erróneos por gramos de diferencia.</li>
      <li><strong>2. Proveedores No Aforados (Lista Blanca):</strong> Grandes proveedores (<em>Nestlé</em>, <em>Carozzi</em>, <em>Ideal/Bimbo</em>, <em>CCU</em>) no se cuentan ítem por ítem en el andén de descarga para no atrasar camiones. El Agente Conciliador es el responsable de hacer la auditoría retroactiva antes de pagar.</li>
      <li><strong>3. Factores de Empaque (Cajas vs. Unidades):</strong> Si la factura viene en cajas y la orden en unidades, la aplicación homologa automáticamente las medidas para no alertar sobreprecios falsos.</li>
    </ul>

    <h2 class="chap-title">7. Cómo Generar y Entregar la Planilla Oficial de Cuentas por Pagar</h2>
    <p>Al finalizar la conciliación en el Paso 2, cuentas con tres herramientas oficiales:</p>
    <ul>
      <li><strong>📥 Descargar Excel PO Completa (.xlsx):</strong> Genera en tu computador la planilla oficial de Finanzas con la Tarjeta de Control (A1:E3), fórmulas SUMPRODUCT y formato condicional (verde para calces y rojo para descalces).</li>
      <li><strong>📋 Exportar Solo Descalces (.xlsx):</strong> Genera un archivo con las líneas que presentan faltantes o sobreprecios. Es el archivo ideal para adjuntar al correo de reclamo al proveedor.</li>
      <li><strong>🌐 Abrir en Google Sheets:</strong> Crea la planilla en Google Drive de PedidosYa con acceso directo para compartir con el Category Manager o tesorería.</li>
    </ul>

    <h2 class="chap-title">8. Directorio de Category Managers y Proveedores</h2>
    <p>Para consultas sobre acuerdos de costo o escalamiento comercial de diferencias:</p>

    <table class="data-table">
      <thead>
        <tr>
          <th>Category Manager</th>
          <th>Categorías Comerciales</th>
          <th>Principales Proveedores Asignados</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>Constanza Urra</strong></td>
          <td>Snacks, Panadería, Desayuno, Huevos</td>
          <td>Nestlé Chile, Ideal (Grupo Bimbo), Evercrisp (PepsiCo), El Toco, Proa, ICB.</td>
        </tr>
        <tr>
          <td><strong>Javiera Rogers</strong></td>
          <td>Bebidas, Cervezas, Líquidos, Abarrotes</td>
          <td>Coca-Cola Embonor, Embotelladora Andina, Comercial CCU, Dysa, Tresmontes.</td>
        </tr>
        <tr>
          <td><strong>Daniela Reyes</strong></td>
          <td>Galletas, Pastas, Chocolates, Confites</td>
          <td>Empresas Carozzi, Costa, Ambrosoli, Vivo.</td>
        </tr>
        <tr>
          <td><strong>Maria Paz Devés</strong></td>
          <td>Carnes, Frescos, Cecinas, Lácteos, Congelados</td>
          <td>Agrosuper, CIAL (San Jorge/Winter), Colun, Santa Elena, Embrio, PF, Ariztía, Minuto Verde, Watt's.</td>
        </tr>
        <tr>
          <td><strong>Daniela Catilao</strong></td>
          <td>Panadería Congelada, Frutas y Verduras, Granel</td>
          <td>Bredenmaster, JJ & Alimentos, Exofrut, Bambus, Punto Azul.</td>
        </tr>
        <tr>
          <td><strong>Nicolas Lopez</strong></td>
          <td>Higiene, Limpieza del Hogar, Cuidado Personal</td>
          <td>Softys (CMPC), Promerco.</td>
        </tr>
        <tr>
          <td><strong>Joaquin Mardones</strong></td>
          <td>Non-Food, Belleza, Cuidado Personal</td>
          <td>Procter & Gamble (P&G).</td>
        </tr>
        <tr>
          <td><strong>Francisco Alvarez</strong></td>
          <td>Carnes Premium, Cortes Especiales</td>
          <td>Los Cabros Asociados.</td>
        </tr>
      </tbody>
    </table>

  </main>

</body>
</html>"""
    with open(HTML_OUT, "w", encoding="utf-8") as f:
        f.write(html_content)
    print(f"✅ Manual HTML no técnico generado en: {HTML_OUT}")

def main():
    create_non_dev_docx()
    create_non_dev_html()
    print("✨ Ambos formatos generados exitosamente para audiencia no técnica.")

if __name__ == '__main__':
    main()
