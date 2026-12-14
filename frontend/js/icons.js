const NS = 'http://www.w3.org/2000/svg';
const PATHS = {
  home: 'M3 11.5 12 4l9 7.5|M5 10v10h14V10|M10 20v-6h4v6',
  building: 'M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17|M15 9h3a1 1 0 0 1 1 1v11|M3 21h18|M9 7h2|M9 11h2|M9 15h2',
  door: 'M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17|M4 21h16|M14 12v.01',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20|M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7|M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35|M15.5 4.3a3.5 3.5 0 0 1 0 6.4',
  user: 'M19 21v-1.5A4.5 4.5 0 0 0 14.5 15h-5A4.5 4.5 0 0 0 5 19.5V21|M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5|M9 13h6|M9 17h6',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2z|M9 8h6|M9 12h6',
  wrench: 'M14.5 6.5a4 4 0 0 0 4.9 4.9L10 20.8a2.1 2.1 0 0 1-3-3z',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9|M10 20a2 2 0 0 0 4 0',
  shield: 'M12 3 5 6v5c0 4.5 2.9 8.3 7 10 4.1-1.7 7-5.5 7-10V6z|M9 12l2 2 4-4',
  menu: 'M4 7h16|M4 12h16|M4 17h16',
  x: 'M6 6l12 12|M18 6 6 18',
  logout: 'M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4|M15 8l4 4-4 4|M19 12H9',
  plus: 'M12 5v14|M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14|M20 20l-4-4',
  chevronL: 'M15 6l-6 6 6 6',
  chevronR: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  alert: 'M12 3 2 20h20z|M12 10v4|M12 17.5v.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  checkCircle: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18|M8 12.5l3 3 5-6',
  xCircle: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18|M9 9l6 6|M15 9l-6 6',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18|M12 11v5|M12 7.5v.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18|M12 7v5l3 2',
  minus: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18|M8 12h8',
  clipboard: 'M9 4h6v3H9z|M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2|M9 12h6|M9 16h6',
  message: 'M4 5h16v11H9l-5 4z',
  edit: 'M4 20h4L19 9l-4-4L4 16z|M13.5 6.5l4 4',
  archive: 'M3 5h18v4H3z|M5 9v10h14V9|M10 13h4',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.7|M20 4v4h-4',
  chart: 'M4 20h16|M7 17v-6|M12 17V6|M17 17v-9',
  download: 'M12 4v11|M7 11l5 5 5-5|M5 20h14',
  settings: 'M4 6h16|M4 12h16|M4 18h16|M9 4v4|M15 10v4|M7 16v4',
  panelLeft: 'M4 5h16v14H4z|M9 5v14',
  arrowLeft: 'M19 12H5|M11 6l-6 6 6 6',
  moreH: 'M3.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0|M10.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0|M17.5 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
  logo: 'M3 11 12 3.5 21 11|M5.5 9v11h13V9|M10 20v-5.5h4V20|M15.5 6.2V4h2.2v4',
  lock: 'M6 11h12v9H6z|M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  key: 'M8 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8|M12 12h9|M18 12v3|M21 12v2',
  wallet: 'M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h11|M16 13.5h.01',
  calendar: 'M4 6h16v14H4z|M4 10h16|M8 3v4|M16 3v4',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12|M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  eyeOff: 'M4 4l16 16|M10.6 6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4|M6.6 7.4A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.1-1|M9.9 9.9a3 3 0 0 0 4.2 4.2',
  copy: 'M9 9h11v11H9z|M5 15H4V4h11v1',
  mapPin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21|M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  printer: 'M7 9V3h10v6|M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2|M7 14h10v7H7z',
};

export function icon(name, { size = 20 } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of (PATHS[name] || PATHS.info).split('|')) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}
