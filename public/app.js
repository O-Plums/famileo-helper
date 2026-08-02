function bindCaptionCounters(root = document) {
  for (const form of root.querySelectorAll("[data-caption-form]")) {
    const input = form.querySelector("[data-caption-input]");
    const counter = form.querySelector("[data-caption-count]");
    if (!input || !counter) {
      continue;
    }
    const update = () => {
      counter.textContent = `${input.value.length} / ${input.maxLength || 1000}`;
    };
    input.addEventListener("input", update);
    update();

    form.addEventListener("submit", () => {
      for (const button of form.querySelectorAll("button[type='submit']")) {
        button.disabled = true;
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindCaptionCounters();
});
