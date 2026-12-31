// Native MathML keeps the same typography online and in offline builds.
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function math(expression) {
  const tokens = String(expression).match(/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z]+ᵢ?|[^\s]/gu) || [];
  const body = tokens.map(token => {
    if (/^\d/.test(token)) return '<mn>' + token + '</mn>';
    if (token.endsWith('ᵢ') && token.length > 1)
      return '<msub><mi>' + token.slice(0, -1) + '</mi><mi>i</mi></msub>';
    if (/^[A-Za-z]+$/.test(token)) return '<mi>' + token + '</mi>';
    return '<mo>' + escape(token) + '</mo>';
  }).join('');
  return '<span class="school-math"><math aria-label="' + escape(expression) + '"><mrow>' + body + '</mrow></math></span>';
}

export function equation(label, expression) {
  return '<div class="school-equation"><span>' + escape(label) + '</span>' + math(expression) + '</div>';
}
