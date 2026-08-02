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
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindCaptionCounters();
});
