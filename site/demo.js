// The landing page's working example. The build inlines this file and pins its hash in the page's security policy.
// The markup already shows the starting answers, so the page reads the same with JavaScript off.
(() => {
  const demo = document.querySelector('.demo');
  const price = demo.querySelector('#demo-price');
  const qty = demo.querySelector('#demo-qty');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const X_MAX = 6.5, Y_MAX = 300;

  // Whole numbers of ten-thousandths, so the answers are exact, as the app's are.
  const decimal = (units, places) => {
    const digits = String(units).padStart(places + 1, '0');
    return `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/\.?0+$/, '');
  };
  const show = (name, text) => demo.querySelectorAll(`[data-value="${name}"]`).forEach((el) => { el.textContent = text; });
  const fill = (input) => input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);

  function draw() {
    const cents = Math.round(price.valueAsNumber * 100), n = qty.valueAsNumber;
    const bill = decimal(cents * n * 108, 4);
    const sheet = [
      `price = ${price.value}`, `qty = ${n}`, 'subtotal = price * qty', 'tax = subtotal * 8%', 'bill = subtotal + tax',
    ];
    show('price', price.value);
    show('qty', String(n));
    show('subtotal', decimal(cents * n, 2));
    show('tax', decimal(cents * n * 8, 4));
    show('bill', bill);
    fill(price);
    fill(qty);

    const x = (n / X_MAX) * 650, y = 300 - (bill / Y_MAX) * 300;
    demo.querySelector('.curve').setAttribute('d', `M0 300L650 ${300 - ((cents * 1.08 * X_MAX) / 100 / Y_MAX) * 300}`);
    demo.querySelector('.guides').setAttribute('d', `M0 ${y}H${x}V300`);
    const point = demo.querySelector('.point');
    point.style.left = `${x / 6.5}%`;
    point.style.top = `${y / 3}%`;
    demo.querySelector('.plot').setAttribute('aria-label', `Graph of bill against qty, with a point at (${n}, ${bill}).`);
    document.querySelector('.open-sheet').href = `app#${sheet.map((line) => `q=${encodeURIComponent(line)}`).join('&')}`;
  }

  /** Lights everything that reads the changed number, then lets it fade. Each move restarts it, so a drag stays lit. */
  function light(name) {
    if (calm.matches) return;
    for (const el of demo.querySelectorAll(`[data-reads~="${name}"]`)) {
      const paint = el instanceof SVGElement ? 'stroke' : 'color';
      el.getAnimations().forEach((a) => a.cancel());
      el.animate([{ [paint]: 'var(--live)' }, { [paint]: 'var(--live)', offset: 0.35 }, {}], { duration: 900, easing: 'ease-out' });
    }
  }

  for (const [input, name] of [[price, 'price'], [qty, 'qty']]) {
    input.disabled = false;
    input.addEventListener('input', () => {
      draw();
      light(name);
    });
  }
  const hint = document.querySelector('.hint');
  hint.textContent = hint.dataset.live;
  // A reload can bring back the sliders where they were left.
  draw();
})();
