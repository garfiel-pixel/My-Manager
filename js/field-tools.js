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
    ['Unit cost', ['Total cost', 'Quantity'], (a, b) => a / b, 'per unit'],
    [
      'Drawing scale',
      ['Drawing length (mm)', 'Scale denominator (1 : n)'],
      (a, b) => (a * b) / 1000,
      'm · verify print scale'
    ],
    [
      'Required production',
      ['Remaining quantity', 'Working days'],
      (a, b) => a / b,
      'units per working day'
    ],
    [
      'Output per hour',
      ['Completed quantity', 'Crew hours'],
      (a, b) => a / b,
      'units per crew hour'
    ],
    [
      'Retention',
      ['Eligible payment', 'Retention (%)'],
      (a, b) => (b <= 100 ? (a * b) / 100 : NaN),
      'withheld before caps'
    ],
    [
      'Release by',
      ['Delivery date', 'Lead time (calendar days)'],
      (a, b) => {
        const date = new Date(a - b * 86400000);
        return Number.isSafeInteger(b) && date.getUTCFullYear() > 0 && date.getUTCFullYear() <= 9999
          ? date.toISOString().slice(0, 10)
          : 'Check calendar days';
      },
      ''
    ]
  ];
  bindTools(panel, tools);
})();
function bindTools(panel, tools) {
  const select = panel.querySelector('select');
  const inputs = [...panel.querySelectorAll('input')];
  const result = panel.querySelector('output');
  function invalid(a, b) {
    return (
      (a < 0 && inputs[0].type !== 'date') ||
      b < 0 ||
      (b === 0 && ![2, 6, 13, 14].includes(select.selectedIndex))
    );
  }
  function refresh() {
    const [, , calculate, unit] = tools[select.selectedIndex];
    const [a, b] = inputs.map(i => i.valueAsNumber);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      result.textContent = 'Enter both values';
      return;
    }
    if (invalid(a, b)) {
      result.textContent = 'Check the dimensions and divisor';
      return;
    }
    if (select.selectedIndex === 13 && b > 100) {
      result.textContent = 'Use a percentage from 0 to 100';
      return;
    }
    const value = calculate(a, b);
    if (typeof value === 'string') {
      result.textContent = value;
      return;
    }
    result.textContent = Number.isFinite(value)
      ? value.toLocaleString(undefined, { maximumFractionDigits: 5 }) + ' ' + unit
      : 'Outside calculation range';
  }
  function choose() {
    inputs.forEach((field, i) => {
      const date = i === 0 && select.selectedIndex === 14;
      field.type = date ? 'date' : 'number';
      field.inputMode = date ? 'text' : 'decimal';
      field.min = date ? '0001-01-01' : '0';
      field.previousElementSibling.textContent = tools[select.selectedIndex][1][i];
      field.value = '';
    });
    refresh();
  }
  tools.forEach(([name]) => select.add(new Option(name)));
  select.addEventListener('change', choose);
  inputs.forEach(field => field.addEventListener('input', refresh));
  document.querySelectorAll('.field-card[data-tool]').forEach(card => {
    card.addEventListener('click', () => {
      select.selectedIndex = Number(card.dataset.tool);
      panel.querySelector('h2').textContent = tools[select.selectedIndex][0];
      choose();
      panel.showModal();
      inputs[0].focus();
    });
  });
  document.getElementById('open-field-tools')?.addEventListener('click', () => panel.showModal());
  choose();
}
