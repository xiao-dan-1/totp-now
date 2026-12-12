// Angles run clockwise from noon, like the remaining-time arc.
const ice = [
  [0, '#0827f7'], [12, '#0073ff'], [30, '#0017a1'], [51, '#609aff'],
  [68, '#0275ff'], [84, '#0934f5'], [106, '#007aff'], [125, '#51bcff'],
  [141, '#123aff'], [160, '#3429b5'], [182, '#0381ff'], [203, '#0069f2'],
  [232, '#001c52'], [270, '#000a21'], [300, '#003052'], [335, '#0065f6'], [360, '#0827f7'],
];
const fire = [
  [0, '#662178'], [17, '#ff6844'], [28, '#ffcc55'], [42, '#c95325'],
  [58, '#73105b'], [69, '#ff4535'], [83, '#ffae4f'], [100, '#f59b2d'],
  [115, '#3238ae'], [138, '#a43eb7'], [158, '#fd7c33'], [174, '#ed3132'],
  [190, '#42359c'], [220, '#0a3973'], [267, '#040419'], [315, '#111f50'],
  [341, '#782833'], [360, '#662178'],
];

function gradient(ctx, stops) {
  const colors = ctx.createConicGradient(-Math.PI / 2, 0, 0);
  for (const [angle, color] of stops) colors.addColorStop(angle / 360, color);
  return colors;
}

export function drawSpectrum(canvas, prism) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !ctx.createConicGradient) return;
  const scale = canvas.width / 1024;
  ctx.scale(scale, scale);
  ctx.translate(512, 512);
  ctx.globalCompositeOperation = 'lighter';

  const cold = gradient(ctx, ice);
  const warm = gradient(ctx, fire);
  // Each sheet folds into a fine edge. Closely spaced paths at the folds
  // and intersections concentrate the light, leaving the middle translucent.
  function sheet(color, radius, amplitude, folds, phase, spread, strength) {
    ctx.strokeStyle = color;
    for (let i = 0; i <= 48; i++) {
      const depth = (i / 48) ** 2;
      const path = new Path2D();
      for (let j = 0; j < 480; j++) {
        const angle = j * Math.PI / 240;
        const bend = Math.sin(folds * angle + phase + depth * .8);
        const ripple = 12 * Math.sin((folds + 1) * angle - phase + depth);
        const r = radius + amplitude * bend + ripple + spread * depth;
        path.lineTo(r * Math.sin(angle), -r * Math.cos(angle));
      }
      path.closePath();
      ctx.globalAlpha = strength * (1 - .8 * depth) * .032;
      ctx.lineWidth = 4.25;
      ctx.stroke(path);
      ctx.globalAlpha = strength * (i === 0 ? .95 : .038);
      ctx.lineWidth = i === 0 ? 1.2 : .65;
      ctx.stroke(path);
    }
  }

  sheet(warm, 427, 11, 3, .45, -38, .86);
  sheet(cold, 324, 8, 2, .75, 20, .55);
  sheet(cold, 337, 18, 3, 2.6, 40, .85);
  sheet(cold, 378, 41, 2, 2.1, -12, .84);
  sheet(cold, 373, 47, 3, 4.4, 20, .97);
  sheet(warm, 392, 38, 3, 1.3, -32, .75);
  sheet(cold, 369, 52, 2, 4.3, 24, .85);
  sheet(cold, 363, 34, 4, .3, -25, .56);
  sheet(warm, 403, 34, 2, -.65, -13, .7);

  // Local highlights at places where several strands converge.
  function flare(angle, radius, width, height, color) {
    ctx.save();
    ctx.rotate(angle * Math.PI / 180);
    ctx.translate(0, -radius);
    ctx.scale(width, height);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.globalAlpha = .62;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  flare(24, 420, 88, 28, '#ff984d');
  flare(55, 355, 65, 36, '#99dfff');
  flare(83, 413, 89, 34, '#ffb952');
  flare(96, 381, 60, 29, '#71efff');
  flare(122, 372, 69, 31, '#38d6ff');
  flare(155, 378, 74, 24, '#ffd36b');
  flare(177, 424, 66, 14, '#ffa570');
  flare(203, 392, 85, 22, '#31cfff');
  flare(349, 349, 76, 14, '#205fff');

  // Diffuse the completed strands only once. Countdown changes use a mask.
  if ('filter' in ctx) {
    ctx.resetTransform();
    ctx.globalAlpha = .60;
    ctx.filter = 'blur(10px)';
    ctx.drawImage(canvas, 0, 0);
    ctx.globalAlpha = .36;
    ctx.filter = 'blur(31px)';
    ctx.drawImage(canvas, 0, 0);
  }

  drawPrism(prism);
}

function drawPrism(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.translate(512, 512);
  // A tinted face cuts through the diffuse light. Its two fine edges separate
  // as the glass turns towards us, then meet again at the next fold.
  const rim = gradient(ctx, [
    [0, '#895aff'], [28, '#fff6c0'], [48, '#ff8e56'], [64, '#acf7ff'],
    [92, '#fdffff'], [118, '#5fbbff'], [153, '#ffddaf'], [174, '#ff808d'],
    [206, '#60e7ff'], [256, '#2957a1'], [290, '#3d4f99'], [334, '#6be4ff'], [360, '#895aff'],
  ]);
  function contour(depth) {
    const edge = new Path2D();
    for (let i = 0; i < 480; i++) {
      const angle = i * Math.PI / 240;
      const bend = 38 * Math.sin(3 * angle - .95) + 9 * Math.sin(5 * angle);
      const width = 12 + 11 * Math.cos(4 * angle + .8);
      const radius = 373 + bend + depth * width;
      edge.lineTo(radius * Math.sin(angle), -radius * Math.cos(angle));
    }
    edge.closePath();
    return edge;
  }

  const edge = contour(1);
  const inner = contour(-1);
  const face = new Path2D(inner);
  face.addPath(edge);
  ctx.fillStyle = '#021134';
  ctx.globalAlpha = .46;
  ctx.fill(face, 'evenodd');
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineWidth = 3.5;
  ctx.globalAlpha = .48;
  ctx.strokeStyle = gradient(ctx, ice);
  ctx.stroke(contour(.76));
  ctx.lineWidth = 1.8;
  ctx.globalAlpha = .83;
  ctx.strokeStyle = rim;
  ctx.stroke(edge);
  ctx.globalAlpha = .33;
  ctx.strokeStyle = gradient(ctx, fire);
  ctx.stroke(inner);
}
