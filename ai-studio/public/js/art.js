// 自繪插圖與圖示
const I = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const icon = {
  chart: I('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'), shape: I('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'), pen: I('<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M13 7l4 4"/>'),
  box: I('<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M8 5.5l9 5V14"/>'), flask: I('<path d="M9 3h6M10 3v6L4.5 18.500A1.7 1.7 0 006 21h12a1.7 1.7 0 001.5-2.500L14 9V3"/><path d="M7.5 15h9"/>'), pack: I('<path d="M6 8h12l1 13H5z"/><path d="M8.5 8V4h7v4M9 13h6"/>'),
  star: I('<path d="M12 3.500l2.6 5.3 5.9.900-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.800L3.5 9.700l5.9-.900z"/>'), down: I('<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>'), copy: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>'), edit: I('<path d="M4 20l1-5L16 4l4 4L9 19z"/>'), next: I('<path d="M5 12h14M13 6l6 6-6 6"/>'), warn: I('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.1"/>'), trash: I('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'), plus: I('<path d="M12 5v14M5 12h14"/>'), print: I('<path d="M7 8V3h10v5M7 17H4V8h16v9h-3"/><path d="M7 14h10v7H7z"/>'),
};
export const landscape = `<svg class="land" viewBox="0 0 1440 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<circle cx="1130" cy="96" r="44" fill="#d3264f"/>
<path d="M0 210 150 120 260 175 420 70 560 165 700 95 850 180 1010 110 1180 190 1330 130 1440 175V300H0z" fill="#2b6b5f"/>
<path d="M420 70 470 125 440 175 520 230H300z" fill="#357a6c"/><path d="M700 95 745 145 715 190 790 235H610z" fill="#357a6c"/>
<path d="M0 245C160 200 300 220 460 240s330-40 520-22 300 32 460 4V300H0z" fill="#dcebe3"/>
<path d="M0 268c220-26 420 6 700-8s500-22 740 2v38H0z" fill="#f4f8f5"/>
<path d="M60 262c130-14 250 0 380 2M880 246c140-6 260 6 400 2" stroke="#9cc4b4" stroke-width="2" fill="none"/></svg>`;
export const craftArt = `<svg viewBox="0 0 360 200" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
<ellipse cx="205" cy="180" rx="150" ry="12" fill="#0a3831" opacity=".35"/>
<path d="M150 178V46l84-20v152z" fill="#f2f4f1"/><path d="M234 26l26 14v138h-26z" fill="#c3cdc8"/>
<path d="M150 92c22 6 34-16 52-8s20 20 32 12M150 138c18-10 26 12 46 4s24-16 38-10M176 40c-4 22 14 26 8 48" stroke="#8fa39b" stroke-width="2.5" fill="none"/>
<circle cx="112" cy="136" r="42" fill="none" stroke="#5aa58d" stroke-width="17"/><path d="M80 112a42 42 0 0150-14" stroke="#b9e0d0" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M148 156a42 42 0 01-50 18" stroke="#2f7b66" stroke-width="6" fill="none" stroke-linecap="round"/>
<path d="M278 178c-22-14-24-46-8-62l4-22h34l4 22c16 16 14 48-8 62z" fill="#6b4a35"/><path d="M304 178c22-14 24-46 8-62l-4-22h-12c6 34 16 58 8 84z" fill="#4d3324"/><path d="M272 130c14 5 32 5 46 0" stroke="#a8795a" stroke-width="3" fill="none"/></svg>`;
const bloom = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 40C-24 24-26-4-12-24-8-8-4-4 0-34 4-4 8-8 12-24 26-4 24 24 0 40z" fill="#d3264f"/><path d="M0 40C24 24 26-4 12-24 8-8 6 10 0 40z" fill="#9c1637"/><path d="M-14 30C-8 42 8 42 14 30 8 34-8 34-14 30z" fill="#4f7d4a"/></g>`;
export const foodArt = `<svg viewBox="0 0 360 200" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
<ellipse cx="200" cy="182" rx="150" ry="11" fill="#5c0f25" opacity=".4"/>
<path d="M150 180c-10-40-8-84 6-104h60c14 20 16 64 6 104z" fill="#f1e2bd"/><path d="M196 76h20c14 20 16 64 6 104h-24c8-36 8-76-2-104z" fill="#d6bf8a"/><path d="M152 78c20-10 46-10 68 0l-6-16h-56z" fill="#e4cf9c"/><rect x="162" y="110" width="42" height="40" rx="3" fill="#fff"/><path d="M183 146v-30M183 124c-8 0-11-5-11-9 7 0 11 3 11 9zM183 134c8 0 11-5 11-9-7 0-11 3-11 9z" stroke="#0e4a41" stroke-width="2" fill="#7fae7a"/>
<path d="M258 180v-66h62v66a8 8 0 01-8 6h-46a8 8 0 01-8-6z" fill="#fbeff1" opacity=".95"/><path d="M262 134h54v44a6 6 0 01-6 5h-42a6 6 0 01-6-5z" fill="#b81c42"/><path d="M302 134h14v44a6 6 0 01-6 5h-8z" fill="#8a1231"/><rect x="254" y="100" width="70" height="16" rx="3" fill="#0e4a41"/>
${bloom(98, 128, 1.25)}${bloom(60, 158, .72)}${bloom(132, 164, .64)}</svg>`;
