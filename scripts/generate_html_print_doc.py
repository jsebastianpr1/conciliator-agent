"""
Script: generate_html_print_doc.py
Genera una versión HTML profesional 100% optimizada para impresión (Ctrl + P / Guardar como PDF)
a partir de la versión actualizada de Documentacion_Agente_Conciliador.docx.
Incluye portada corporativa, tabla de contenidos, estilos @media print, maquetación A4,
encabezados repetitivos y tipografía ejecutiva.
"""

import os
import sys
import docx
import html

DOC_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Documentacion_Agente_Conciliador.docx")
HTML_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Documentacion_Agente_Conciliador_Imprimir.html")

CSS_PRINT = """
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap');

:root {
  --peya-red: #FF1A53;
  --peya-dark: #0F172A;
  --peya-slate: #334155;
  --peya-light: #F8FAFC;
  --peya-border: #E2E8F0;
  --peya-blue: #2563EB;
  --peya-emerald: #059669;
  --peya-amber: #D97706;
}

* {
  box-sizing: border-box;
}

body {
  font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  color: #1E293B;
  background: #F1F5F9;
  margin: 0;
  padding: 0;
  font-size: 13px;
  line-height: 1.6;
}

.screen-header {
  background: #0F172A;
  color: #FFFFFF;
  padding: 16px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: sticky;
  top: 0;
  z-index: 1000;
  box-shadow: 0 4px 12px rgba(0,0,0,0.15);
}

.btn-print {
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
  transition: all 0.2s ease;
  box-shadow: 0 2px 8px rgba(255, 26, 83, 0.4);
}

.btn-print:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(255, 26, 83, 0.6);
}

.document-container {
  max-width: 900px;
  margin: 30px auto;
  background: #FFFFFF;
  padding: 50px 65px;
  box-shadow: 0 8px 30px rgba(0,0,0,0.08);
  border-radius: 12px;
}

/* PORTADA */
.cover-page {
  text-align: center;
  padding: 40px 20px 60px 20px;
  border-bottom: 2px solid var(--peya-border);
  margin-bottom: 40px;
}

.cover-badge {
  display: inline-block;
  background: #FFF1F4;
  color: var(--peya-red);
  padding: 6px 16px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 16px;
}

.cover-title {
  font-size: 32px;
  font-weight: 800;
  color: var(--peya-dark);
  margin: 0 0 12px 0;
  line-height: 1.25;
}

.cover-subtitle {
  font-size: 16px;
  color: var(--peya-blue);
  font-weight: 600;
  margin: 0 0 20px 0;
}

.cover-desc {
  font-size: 14px;
  color: var(--peya-slate);
  max-width: 680px;
  margin: 0 auto 30px auto;
}

.cover-meta {
  display: flex;
  justify-content: center;
  gap: 24px;
  font-size: 12px;
  color: #64748B;
  border-top: 1px solid var(--peya-border);
  padding-top: 20px;
  flex-wrap: wrap;
}

/* ENCABEZADOS Y SECCIONES */
h1.chapter-title {
  font-size: 22px;
  font-weight: 800;
  color: var(--peya-dark);
  border-bottom: 2px solid var(--peya-red);
  padding-bottom: 8px;
  margin-top: 45px;
  margin-bottom: 20px;
}

h2.section-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--peya-dark);
  margin-top: 30px;
  margin-bottom: 12px;
  padding-left: 10px;
  border-left: 4px solid var(--peya-blue);
}

h3.sub-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--peya-slate);
  margin-top: 22px;
  margin-bottom: 10px;
}

p {
  margin: 0 0 12px 0;
  text-align: justify;
}

/* TABLAS */
.table-wrapper {
  margin: 18px 0;
  overflow-x: auto;
}

table.print-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  margin: 10px 0;
}

table.print-table th {
  background: #0F172A;
  color: #FFFFFF;
  font-weight: 700;
  text-align: left;
  padding: 8px 10px;
  border: 1px solid #334155;
}

table.print-table td {
  padding: 7px 10px;
  border: 1px solid var(--peya-border);
  vertical-align: top;
}

table.print-table tr:nth-child(even) td {
  background: #F8FAFC;
}

/* CÓDIGO Y PRE */
pre, code {
  font-family: 'JetBrains Mono', Consolas, Monaco, monospace;
}

pre {
  background: #0F172A;
  color: #F8FAFC;
  padding: 14px 18px;
  border-radius: 8px;
  font-size: 11.5px;
  overflow-x: auto;
  line-height: 1.5;
  margin: 14px 0;
  border-left: 4px solid var(--peya-red);
}

code {
  background: #F1F5F9;
  color: #E11D48;
  padding: 2px 5px;
  border-radius: 4px;
  font-size: 11.5px;
}

pre code {
  background: transparent;
  color: inherit;
  padding: 0;
}

.callout {
  background: #F8FAFC;
  border-left: 4px solid var(--peya-blue);
  padding: 14px 18px;
  border-radius: 0 8px 8px 0;
  margin: 18px 0;
}

.callout.danger {
  background: #FFF1F4;
  border-left-color: var(--peya-red);
}

.callout.success {
  background: #ECFDF5;
  border-left-color: var(--peya-emerald);
}

.callout.warning {
  background: #FFFBEB;
  border-left-color: var(--peya-amber);
}

/* REGLAS EXCLUSIVAS DE IMPRESIÓN */
@media print {
  @page {
    size: A4 portrait;
    margin: 16mm 14mm 16mm 14mm;
  }

  body {
    background: #FFFFFF !important;
    font-size: 11pt !important;
    line-height: 1.5 !important;
    color: #000000 !important;
  }

  .screen-header {
    display: none !important;
  }

  .document-container {
    max-width: 100% !important;
    margin: 0 !important;
    padding: 0 !important;
    box-shadow: none !important;
    border-radius: 0 !important;
  }

  h1.chapter-title {
    page-break-before: always !important;
    break-before: page !important;
    margin-top: 0 !important;
    padding-top: 10pt !important;
    font-size: 18pt !important;
  }

  .cover-page {
    page-break-after: always !important;
    break-after: page !important;
    padding-top: 120pt !important;
    padding-bottom: 80pt !important;
    border-bottom: none !important;
  }

  h2.section-title, h3.sub-title {
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  table.print-table {
    page-break-inside: auto !important;
    font-size: 9.5pt !important;
  }

  tr {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  thead {
    display: table-header-group !important;
  }

  pre {
    background: #F8FAFC !important;
    color: #0F172A !important;
    border: 1px solid #CBD5E1 !important;
    border-left: 4pt solid #FF1A53 !important;
    font-size: 8.5pt !important;
    page-break-inside: avoid !important;
  }
}
"""

def docx_to_html(doc):
    out = []
    
    # Portada
    out.append("""
    <div class="cover-page">
      <div class="cover-badge">Documentación Oficial de Producción</div>
      <h1 class="cover-title">AGENTE CONCILIADOR</h1>
      <div class="cover-subtitle">Axteroid Dmarts Conciliator WebApp &bull; Sociedad SAP 6202</div>
      <div class="cover-desc">
        Manual integral de arquitectura, algoritmos de conciliación 3-Way Matching,
        especificaciones BigQuery (incluyendo integración <code>sap_report_3wm</code>),
        reglas de auditoría SKU x SKU y guía operacional para Cuentas por Pagar.
      </div>
      <div class="cover-meta">
        <div><strong>Entidad:</strong> Delivery Hero Stores Chile SpA (Sociedad 6202)</div>
        <div><strong>Almacén:</strong> CH_36_CD_Chile (CD 36)</div>
        <div><strong>Versión:</strong> Producción 2026 (Actualizada para Impresión)</div>
      </div>
    </div>
    """)

    # Recorrer párrafos y elementos del body en orden
    for block in doc.element.body:
        tag = block.tag.split('}')[-1]
        
        if tag == 'p':
            p = docx.text.paragraph.Paragraph(block, doc)
            text = p.text.strip()
            if not text:
                continue
                
            style = p.style.name if p.style else ""
            
            # Detectar portada original para omitir duplicados
            if "DOCUMENTACIÓN TÉCNICA Y FUNCIONAL" in text or "Axteroid Dmarts Conciliator WebApp" in text:
                continue
                
            if style == 'Heading 1' or (text.startswith(tuple(f"{i}. " for i in range(1, 19))) and 'Heading' in style):
                out.append(f'<h1 class="chapter-title">{html.escape(text)}</h1>')
            elif style == 'Heading 2' or (len(text) > 3 and text[:3].replace('.', '').isdigit() and '.' in text[:5] and 'Heading' in style):
                out.append(f'<h2 class="section-title">{html.escape(text)}</h2>')
            elif style == 'Heading 3':
                out.append(f'<h3 class="sub-title">{html.escape(text)}</h3>')
            elif text.startswith("SELECT") or text.startswith("WITH ") or "FROM `peya-" in text:
                out.append(f'<pre><code>{html.escape(p.text)}</code></pre>')
            else:
                # Párrafo estándar con formato de runs
                runs_html = []
                for r in p.runs:
                    t = html.escape(r.text)
                    if r.bold and r.italic:
                        t = f"<strong><em>{t}</em></strong>"
                    elif r.bold:
                        t = f"<strong>{t}</strong>"
                    elif r.italic:
                        t = f"<em>{t}</em>"
                    if r.font.name in ('Consolas', 'Courier New', 'JetBrains Mono'):
                        t = f"<code>{t}</code>"
                    runs_html.append(t)
                
                para_content = "".join(runs_html) if runs_html else html.escape(text)
                
                # Resaltar callouts si tiene advertencias o criterios
                if "NO NECESARIAMENTE" in text or "⚠️" in text or "Criterio de Coincidencia" in text:
                    out.append(f'<div class="callout warning"><p>{para_content}</p></div>')
                else:
                    out.append(f'<p>{para_content}</p>')
                    
        elif tag == 'tbl':
            t = docx.table.Table(block, doc)
            out.append('<div class="table-wrapper"><table class="print-table">')
            
            for row_idx, row in enumerate(t.rows):
                if row_idx == 0:
                    out.append('<thead><tr>')
                    for cell in row.cells:
                        out.append(f'<th>{html.escape(cell.text.strip())}</th>')
                    out.append('</tr></thead><tbody>')
                else:
                    out.append('<tr>')
                    for cell in row.cells:
                        c_text = cell.text.strip()
                        out.append(f'<td>{html.escape(c_text)}</td>')
                    out.append('</tr>')
            out.append('</tbody></table></div>')

    return "\n".join(out)

def main():
    if not os.path.exists(DOC_PATH):
        print(f"Error: {DOC_PATH} no existe.")
        sys.exit(1)

    print("Cargando documento docx para compilar versión HTML de impresión...")
    doc = docx.Document(DOC_PATH)
    body_html = docx_to_html(doc)

    full_html = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Documentación Oficial · Agente Conciliador Dmarts Chile (Para Impresión)</title>
  <style>
{CSS_PRINT}
  </style>
</head>
<body>

  <!-- Barra de control en pantalla -->
  <div class="screen-header">
    <div style="display:flex; align-items:center; gap:12px;">
      <span style="font-size:22px;">⚡</span>
      <div>
        <div style="font-weight:800; font-size:15px; letter-spacing:0.3px;">AGENTE CONCILIADOR DMARTS CHILE (SOCIEDAD 6202)</div>
        <div style="font-size:12px; color:#94A3B8;">Documentación Técnica & Funcional Optimizada para Impresión (A4 / PDF)</div>
      </div>
    </div>
    <div style="display:flex; gap:10px; align-items:center;">
      <span style="font-size:12px; color:#94A3B8; margin-right:10px;">Presiona Ctrl + P o el botón:</span>
      <button class="btn-print" onclick="window.print()">
        🖨️ Imprimir / Guardar como PDF
      </button>
    </div>
  </div>

  <main class="document-container">
{body_html}
  </main>

</body>
</html>"""

    with open(HTML_PATH, "w", encoding="utf-8") as f:
        f.write(full_html)

    print(f"✅ Versión HTML imprimible generada exitosamente en: {HTML_PATH}")

if __name__ == '__main__':
    main()
