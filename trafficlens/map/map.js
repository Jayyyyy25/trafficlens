const svg = document.getElementById("map");
const legend = document.getElementById("legend");
const ns = "http://www.w3.org/2000/svg";
let state, context = [],
  trees = [],
  zoom = 1,
  pan = [0, 0],
  drag, moved = false;

function notify(type, fields = {}) {
  parent.postMessage({
    isStreamlitMessage: true,
    type: "streamlit:" + type,
    ...fields
  }, "*");
}

function node(parent, tag, attributes) {
  const item = document.createElementNS(ns, tag);
  for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value);
  parent.append(item);
  return item;
}

function viewport() {
  const w = svg.clientWidth,
    h = svg.clientHeight;
  svg.setAttribute("viewBox", [w / 2 - w / (2 * zoom) + pan[0], h / 2 - h / (2 * zoom) + pan[1], w / zoom, h / zoom].join(" "));
}

function zoomBy(factor) {
  zoom = Math.max(0.45, Math.min(5, zoom * factor));
  viewport();
}
document.querySelector("#plus").onclick = () => zoomBy(1.35);
document.querySelector("#minus").onclick = () => zoomBy(1 / 1.35);
document.querySelector("#fit").onclick = () => {
  zoom = 1;
  pan = [0, 0];
  viewport();
};
svg.onpointerdown = event => {
  if (event.button === 0) {
    drag = [event.clientX, event.clientY];
    moved = false;
  }
};
svg.onpointermove = event => {
  if (!drag) return;
  const dx = event.clientX - drag[0],
    dy = event.clientY - drag[1];
  if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
  moved = true;
  svg.setPointerCapture(event.pointerId);
  pan = [pan[0] - dx / zoom, pan[1] - dy / zoom];
  drag = [event.clientX, event.clientY];
  viewport();
};
window.addEventListener("pointerup", () => {
  drag = null;
});
svg.onpointercancel = () => {
  drag = null;
  moved = true;
};

function renderLegend(data, maximum) {
  legend.replaceChildren();
  legend.classList.toggle("results", data.complete);
  if (!data.complete) {
    legend.textContent = data.markers.length ? "Selected block · full car closure" : "Click a block to preview a closure";
    return;
  }
  const title = document.createElement("b");
  title.textContent = (data.mode === "Change" ? "Change in modeled volume" : "Modeled volume") + " · vehicles per modeled period";
  legend.append(title);
  const swatches = data.mode === "Change" ?
    [
      ["Closed", "#32342e", true],
      ["Increase", "#c65c10"],
      ["Decrease", "#3771a8", true],
      ["Unchanged", "#aaa99f"]
    ] :
    [
      ["0", "#c6c6ba"],
      [String(maximum), "#205d59"]
    ];
  if (data.mode === "With closure") swatches.push(["Closed", "#32342e", true]);
  for (const [name, color, dashed] of swatches) {
    const label = document.createElement("span"),
      line = document.createElement("i");
    line.style.setProperty("--color", color);
    if (dashed) line.className = "dash";
    label.append(line, name);
    legend.append(label);
  }
}

function draw() {
  if (!state || !svg.clientWidth || !svg.clientHeight) return;
  const w = svg.clientWidth,
    h = svg.clientHeight,
    edges = state.edges;
  const focus = edges.filter(edge => edge.pick).flatMap(edge => edge.xy);
  if (!focus.length) return;
  const xs = focus.map(p => p[0]),
    ys = focus.map(p => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    bottom = Math.min(...ys),
    top = Math.max(...ys);
  const scale = Math.min(w * .56 / Math.max(right - left, .0001), h * .42 / Math.max(top - bottom, .0001));
  const project = p => [w / 2 + (p[0] - (right + left) / 2) * scale, h * .48 + ((top + bottom) / 2 - p[1]) * scale];
  const path = points => points.map((p, i) => (i ? "L" : "M") + project(p).map(v => v.toFixed(2)).join(" ")).join("");
  svg.replaceChildren();
  const defs = node(svg, "defs", {});
  const hatch = node(defs, "pattern", {
    id: "closure-hatch",
    width: 5,
    height: 5,
    patternUnits: "userSpaceOnUse",
    patternTransform: "rotate(35)"
  });
  node(hatch, "rect", {
    width: 5,
    height: 5,
    fill: "#e9e7df"
  });
  node(hatch, "rect", {
    width: 2.5,
    height: 5,
    fill: "#242620"
  });
  const land = node(svg, "g", {}),
    roads = node(svg, "g", {});
  for (const [kind, points] of context) {
    const d = path(points);
    if (kind === "road") {
      node(roads, "path", {
        d,
        fill: "none",
        stroke: "#fffef9",
        "stroke-width": 8,
        "stroke-linecap": "round",
        "stroke-linejoin": "round"
      });
    } else {
      node(land, "path", {
        d: d + "Z",
        fill: kind === "green" ? "#d9e2c9" : "#e8e3d8",
        stroke: kind === "green" ? "#ccd7bb" : "#d5cfc2",
        "stroke-width": 0.8
      });
    }
  }
  for (const point of trees) {
    const [cx, cy] = project(point);
    node(land, "circle", {
      cx,
      cy,
      r: 4.2,
      fill: "#afc397",
      opacity: .85
    });
  }
  const change = state.mode === "Change",
    absolute = state.complete && !change;
  const maximum = Math.max(0, ...edges.map(e => Math.max(e.baseline || 0, e.scenario || 0)));
  const quantity = e => state.mode === "Baseline" ? e.baseline : e.scenario;
  const isClosed = e => e.closed && state.mode !== "Baseline";
  const weight = e => isClosed(e) ? 5 : absolute ? quantity(e) / Math.max(1, maximum) : Math.abs(e.change) || (e.pick ? 0.5 : 0);
  const ordered = edges.slice().sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)) || weight(a) - weight(b));
  for (const edge of ordered) {
    const closed = isClosed(edge),
      changed = state.complete && change && edge.change !== 0;
    let color = edge.pick && !state.complete ? "#ada797" : "#c6c6ba";
    let width = edge.pick && !state.complete ? 5 : 3;
    if (absolute && quantity(edge) > 0) {
      const fraction = quantity(edge) / Math.max(1, maximum);
      color = "hsl(175 48% " + (65 - 40 * fraction) + "%)";
      width = 3 + 4 * fraction;
    }
    if (changed) {
      color = edge.change > 0 ? "#c65c10" : "#3771a8";
      width = 6;
    }
    if (closed) {
      color = state.complete ? "url(#closure-hatch)" : "#32342e";
      width = state.complete ? 9 : 6;
    }
    const d = path(edge.xy);
    node(svg, "path", {
      d,
      fill: "none",
      stroke: "#fffdf6",
      "stroke-width": width + 3,
      "stroke-linecap": "round"
    });
    node(svg, "path", {
      d,
      fill: "none",
      stroke: color,
      "stroke-width": width,
      "stroke-linecap": "round",
      "stroke-dasharray": !closed && changed && edge.change < 0 ? "5 4" : "none"
    });
  }
  const inspected = edges.find(e => e.id === state.inspected);
  if (inspected) node(svg, "path", {
    d: path(inspected.xy),
    stroke: "#252521",
    "stroke-width": 2,
    fill: "none",
    "stroke-dasharray": "1 3"
  });
  // Place each label along an actual modeled segment near the center of the study.
  for (const street of new Set(edges.map(e => e.street))) {
    const candidates = edges.filter(e => e.street === street).map(e => {
      const [a, b] = e.xy.map(project), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      return {
        x,
        y,
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI,
        score: Math.hypot((x - w / 2) * .7, (y - h / 2) * .9) - Math.min(50, Math.hypot(b[0] - a[0], b[1] - a[1]))
      };
    });
    const p = candidates.sort((a, b) => a.score - b.score)[0];
    let angle = p.angle;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    node(svg, "text", {
      transform: "translate(" + p.x + " " + (p.y - 7) + ") rotate(" + angle + ")",
      "text-anchor": "middle"
    }).textContent = street;
  }
  for (const [point, label] of state.markers) {
    const [cx, cy] = project(point);
    const marker = node(svg, "circle", {
      cx,
      cy,
      r: 5,
      fill: "white",
      stroke: "#232621",
      "stroke-width": 2.5
    });
    node(marker, "title", {}).textContent = label;
  }
  for (const e of ordered.filter(e => state.complete || e.pick)) {
    const hit = node(svg, "path", {
      d: path(e.xy),
      stroke: "transparent",
      "stroke-width": 13,
      fill: "none",
      class: "hit",
      "data-id": e.id
    });
    node(hit, "title", {}).textContent = e.street;
    hit.onclick = () => {
      if (!moved) notify("setComponentValue", {
        value: {
          id: e.id,
          nonce: crypto.randomUUID(),
          version: state.version
        },
        dataType: "json"
      });
    };
  }
  renderLegend(state, maximum);
  viewport();
}
new ResizeObserver(draw).observe(svg);
window.addEventListener("message", e => {
  if (e.source !== parent || e.data?.type !== "streamlit:render") return;
  state = e.data.args;
  draw();
  notify("setFrameHeight", {
    height: 600
  });
});
fetch("./context.json").then(r => r.json()).then(data => {
  context = data.features;
  trees = data.trees;
  draw();
}).catch(() => draw());
notify("componentReady", {
  apiVersion: 1
});
