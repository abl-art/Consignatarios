// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { sanearHtml, htmlATexto } from '@/lib/notas-html'

describe('sanearHtml', () => {
  it('conserva el formato del editor', () => {
    const html = '<div><b>a</b> <i>b</i> <u>c</u></div><ul><li>uno</li></ul><h2>t</h2><table><tbody><tr><td colspan="2">x</td></tr></tbody></table>'
    expect(sanearHtml(html)).toBe(html)
  })
  it('conserva estilos útiles de Word y Excel y quita el resto', () => {
    const r = sanearHtml('<p class="MsoNormal" style="color:#ff0000;font-weight:bold;mso-fareast-language:EN-US;position:fixed;text-align:center;font-size:11.0pt">x<o:p></o:p></p>')
    expect(r).toBe('<p style="color:#ff0000;font-weight:bold;text-align:center;font-size:11.0pt">x</p>')
  })
  it('quita scripts, eventos, iframes y hojas de estilo', () => {
    const r = sanearHtml('<style>p{}</style><script>alert(1)</script><iframe src="https://x.com"></iframe><img src="https://x.com/a.png" onerror="alert(1)"><svg onload="alert(1)"></svg><b onclick="x()">ok</b>')
    expect(r).toBe('<img src="https://x.com/a.png" /><b>ok</b>')
  })
  it('limita los destinos de enlaces e imágenes', () => {
    expect(sanearHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript')
    expect(sanearHtml('<a href=" jAvascript:alert(1)">x</a>')).not.toMatch(/javascript/i)
    expect(sanearHtml('<a href="https://x.com">x</a>')).toContain('href="https://x.com"')
    expect(sanearHtml('<a href="mailto:a@b.com">x</a>')).toContain('mailto:a@b.com')
    expect(sanearHtml('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png;base64,AAAA')
    expect(sanearHtml('<img src="data:text/html,x"><img src="http://x.com/a.png"><img>')).toBe('')
    expect(sanearHtml('<p style="color:url(javascript:1)">x</p>')).toBe('<p>x</p>')
  })
  it('sanear dos veces da lo mismo', () => {
    const una = sanearHtml('a & b &lt;script&gt;&nbsp;<a href="https://x.com?a=1&b=2">x</a><br>')
    expect(sanearHtml(una)).toBe(una)
    expect(una).toContain('&lt;script&gt;')
  })
})

describe('htmlATexto', () => {
  it('separa líneas, viñetas y celdas', () => {
    expect(htmlATexto('hola<div>uno</div><div><br></div><div>dos</div><ul><li>a</li><li>b</li></ul>')).toBe('hola\nuno\n\ndos\n- a\n- b')
    expect(htmlATexto('<table><tr><td>1</td><td>2</td></tr><tr><td>3</td></tr></table>')).toBe('1\t2\n3')
  })
  it('decodifica entidades y no deja scripts', () => {
    expect(htmlATexto('a &amp; b &lt;c&gt; &amp;lt;&nbsp;d<script>x()</script>')).toBe('a & b <c> &lt; d')
  })
})
