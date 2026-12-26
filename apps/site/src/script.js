// Lets a visitor pick a request and copy text, and brings in the fifty pointers.

/** @type {NodeListOf<HTMLButtonElement>} */
const says = document.querySelectorAll('.you button');
/** @type {NodeListOf<HTMLElement>} */
const turns = document.querySelectorAll('.turn');
says.forEach((say, picked) => {
  say.onclick = () => {
    says.forEach((other, i) => {
      other.setAttribute('aria-pressed', String(i === picked));
    });
    turns.forEach((turn, i) => {
      turn.hidden = i !== picked;
    });
  };
});

/** @type {NodeListOf<HTMLButtonElement>} */
const copies = document.querySelectorAll('[data-copy]');
for (const button of copies) {
  const label = button.textContent;
  button.onclick = async () => {
    const words = document.getElementById(button.dataset.copy ?? '')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(words.trim().replace(/[ \t]+/g, ' '));
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select the text to copy it';
    }
    setTimeout(() => {
      button.textContent = label;
    }, 1800);
  };
}

const pages = document.querySelector('svg.fifty');
if (pages && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
  pages.classList.add('wait');
  new IntersectionObserver(
    ([entry], observer) => {
      if (!entry?.isIntersecting) return;
      pages.classList.replace('wait', 'go');
      observer.disconnect();
    },
    { threshold: 0.35 },
  ).observe(pages);
}
