/* Small offline helpers. No project data or network access. */
(function () {
  'use strict';
  const panel = document.getElementById('field-tools');
  if (!panel) {
    return;
  }
  const tools = [
    ['Diagonal', ['Length', 'Width'], (a, b) => Math.hypot(a, b), 'length units'],
    ['Gradient', ['Rise', 'Horizontal run'], (a, b) => (100 * a) / b, '%'],
    ['Rise from grade', ['Run', 'Grade (%)'], (a, b) => (a * b) / 100, 'length units'],
    [
      'Slope angle',
      ['Rise', 'Horizontal run'],
      (a, b) => (Math.atan(a / b) * 180) / Math.PI,
      'degrees'
    ],
    ['Rectangle area', ['Length', 'Width'], (a, b) => a * b, 'square units'],
    ['Slab volume', ['Area (m²)', 'Thickness (mm)'], (a, b) => (a * b) / 1000, 'm³'],
    ['Waste allowance', ['Net quantity', 'Waste (%)'], (a, b) => a * (1 + b / 100), 'units'],
    [
      'Truck loads',
      ['Loose volume (m³)', 'Usable capacity (m³)'],
      (a, b) => Math.ceil(a / b),
      'loads'
    ],
    ['Crew duration', ['Quantity', 'Output per shift'], (a, b) => Math.ceil(a / b), 'shifts'],
    ['Unit cost', ['Total cost', 'Quantity'], (a, b) => a / b, 'per unit']
  ];
  const select = panel.querySelector('select');
  const inputs = [...panel.querySelectorAll('input')];
  const result = panel.querySelector('output');
  function refresh() {
    const [, , calculate, unit] = tools[select.selectedIndex];
    const [a, b] = inputs.map(i => i.valueAsNumber);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      result.textContent = 'Enter both values';
      return;
    }
    if (a < 0 || b < 0 || (b === 0 && ![2, 6].includes(select.selectedIndex))) {
      result.textContent = 'Check the dimensions and divisor';
      return;
    }
    const value = calculate(a, b);
    result.textContent = Number.isFinite(value)
      ? value.toLocaleString(undefined, { maximumFractionDigits: 5 }) + ' ' + unit
      : 'Outside calculation range';
  }
  function choose() {
    inputs.forEach((field, i) => {
      field.previousElementSibling.textContent = tools[select.selectedIndex][1][i];
      field.value = '';
    });
    refresh();
  }
  tools.forEach(([name]) => select.add(new Option(name)));
  select.addEventListener('change', choose);
  inputs.forEach(field => field.addEventListener('input', refresh));
  document.getElementById('open-field-tools').addEventListener('click', () => panel.showModal());
  choose();
})();
