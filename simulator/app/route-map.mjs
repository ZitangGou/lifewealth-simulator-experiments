const inset = 20;
const bends = [[0, .69], [.14, .69], [.32, .29], [.48, .29], [.63, .58], [.75, .58], [.9, .23], [1, .23]];
const clamp = (value) => Math.min(1, Math.max(0, value));

function routeHeight(progress) {
  const end = bends.findIndex(([x]) => x >= progress);
  if (end <= 0) return bends[0][1];
  const [left, start] = bends[end - 1];
  const [right, finish] = bends[end];
  const t = (progress - left) / (right - left);
  return start + (finish - start) * t * t * (3 - 2 * t);
}

export function mountRouteMap(plot, { start, end, now, marks, select }) {
  const canvas = plot.querySelector("canvas");
  const pen = canvas.getContext("2d");
  const cursor = plot.querySelector(".route-cursor");
  const ageLabel = document.createElement("span");
  cursor.append(ageLabel);
  const range = plot.querySelector("input");
  const span = end - start;
  const fraction = (age) => (age - start) / span;
  let width;
  let height;
  let pointer;

  const x = (part) => inset + part * (width - inset * 2);
  const y = (part) => routeHeight(part) * height;
  const moveCursor = (part, age) => {
    const top = y(part);
    cursor.style.transform = `translate3d(${x(part)}px, ${top}px, 0)`;
    cursor.classList.toggle("label-below", top < 41);
    if (ageLabel.textContent !== String(age)) ageLabel.textContent = age;
  };

  function trace(finish) {
    pen.beginPath();
    pen.moveTo(x(0), y(0));
    for (let index = 1; index <= 80; index++) {
      const part = finish * index / 80;
      pen.lineTo(x(part), y(part));
    }
    pen.stroke();
  }

  function dot(part, radius, color) {
    pen.fillStyle = color;
    pen.beginPath();
    pen.arc(x(part), y(part), radius, 0, Math.PI * 2);
    pen.fill();
  }

  function draw() {
    width = plot.clientWidth;
    height = plot.clientHeight;
    if (width <= 2 * inset || !height) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.lineCap = "round";
    pen.lineWidth = 3;
    pen.strokeStyle = "#7296e0";
    pen.setLineDash([2, 7]);
    trace(1);
    pen.setLineDash([]);
    pen.lineWidth = 4;
    pen.strokeStyle = "#ffd45c";
    trace(fraction(now));
    for (const [age, type] of marks) {
      if (age < start || age > end || age === now) continue;
      const part = fraction(age);
      dot(part, 5, "#172d67");
      dot(part, 3.3, { event: "#ff966e", action: "#f9d060", goal: "#b6cbff" }[type]);
    }
    dot(fraction(now), 5, "#ffd45c");
    moveCursor(fraction(Number(range.value)), Number(range.value));
  }

  function preview(part, commit) {
    const age = start + Math.round(part * span);
    range.value = age;
    moveCursor(commit ? fraction(age) : part, age);
    select(age, commit);
  }

  function follow(event, commit) {
    const part = clamp((event.clientX - pointer.left - inset) / (width - 2 * inset));
    preview(part, commit);
  }

  plot.addEventListener("pointerdown", (event) => {
    if (pointer || !event.isPrimary || event.button !== 0) return;
    pointer = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      initial: fraction(Number(range.value)), left: plot.getBoundingClientRect().left,
    };
    plot.setPointerCapture(pointer.id);
  });
  plot.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer?.id) return;
    const deltaX = Math.abs(event.clientX - pointer.x);
    const deltaY = Math.abs(event.clientY - pointer.y);
    if (!plot.hasAttribute("data-dragging") && (deltaX < 4 || deltaX < deltaY)) return;
    plot.setAttribute("data-dragging", "");
    follow(event, false);
  });
  plot.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pointer?.id) return;
    const isTap = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 7;
    if (isTap || plot.hasAttribute("data-dragging")) follow(event, true);
    plot.removeAttribute("data-dragging");
    pointer = null;
  });
  const endDrag = (event) => {
    if (event.pointerId !== pointer?.id) return;
    const initial = pointer.initial;
    pointer = null;
    plot.removeAttribute("data-dragging");
    preview(initial, true);
  };
  plot.addEventListener("pointercancel", endDrag);
  plot.addEventListener("lostpointercapture", endDrag);
  range.addEventListener("input", () => preview(fraction(Number(range.value)), true));
  const resize = new ResizeObserver(draw);
  resize.observe(plot);
  draw();

  return {
    selectAge(age) { preview(clamp(fraction(age)), true); },
    destroy() { resize.disconnect(); },
  };
}
