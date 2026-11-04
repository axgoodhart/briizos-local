const switcher = document.querySelector('.world-switcher');
const constellation = document.querySelector('.constellation');
const worlds = [...document.querySelectorAll('.world')];
const resetButton = document.querySelector('#reset-worlds');
const motionButton = document.querySelector('#motion-toggle');
const stateText = document.querySelector('#state-text');
const canvas = document.querySelector('#atmosphere');
const context = canvas.getContext('2d');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let activeWorld = null;
let motionEnabled = !reduceMotion.matches;
let animationFrame = null;
let particles = [];
let width = 0;
let height = 0;
let pixelRatio = 1;

const names = {
  home: 'Home',
  music: 'Music',
  school: 'School'
};

function setActiveWorld(name) {
  activeWorld = activeWorld === name ? null : name;
  switcher.dataset.active = activeWorld || 'all';
  document.body.dataset.world = activeWorld || 'all';
  stateText.textContent = activeWorld ? `${names[activeWorld]} world in focus` : 'All worlds at rest';
  resetButton.disabled = !activeWorld;

  worlds.forEach((world) => {
    const selected = world.dataset.world === activeWorld;
    world.setAttribute('aria-pressed', String(selected));
    world.setAttribute(
      'aria-label',
      selected ? `Release the ${names[world.dataset.world]} world` : `Focus the ${names[world.dataset.world]} world`
    );
  });
}

function resetWorlds() {
  if (activeWorld) setActiveWorld(activeWorld);
}

function syncMotionControl() {
  document.body.dataset.motion = motionEnabled ? 'playing' : 'paused';
  motionButton.setAttribute('aria-pressed', String(motionEnabled));
  motionButton.textContent = motionEnabled ? 'Pause drift' : 'Resume drift';

  if (motionEnabled && !animationFrame) {
    animationFrame = requestAnimationFrame(drawAtmosphere);
  } else if (!motionEnabled && animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
    drawAtmosphere(performance.now(), false);
  }
}

worlds.forEach((world) => {
  world.addEventListener('click', () => setActiveWorld(world.dataset.world));
});

resetButton.addEventListener('click', resetWorlds);

motionButton.addEventListener('click', () => {
  motionEnabled = !motionEnabled;
  syncMotionControl();
});

constellation.addEventListener('keydown', (event) => {
  const currentIndex = worlds.indexOf(document.activeElement);
  if (currentIndex < 0) return;

  let nextIndex = null;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % worlds.length;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + worlds.length) % worlds.length;
  if (event.key === 'Home') nextIndex = 0;
  if (event.key === 'End') nextIndex = worlds.length - 1;

  if (nextIndex !== null) {
    event.preventDefault();
    worlds[nextIndex].focus();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') resetWorlds();
});

switcher.addEventListener('pointermove', (event) => {
  if (!motionEnabled || event.pointerType === 'touch') return;
  const bounds = switcher.getBoundingClientRect();
  const x = ((event.clientX - bounds.left) / bounds.width - .5) * 18;
  const y = ((event.clientY - bounds.top) / bounds.height - .5) * 14;
  constellation.style.setProperty('--parallax-x', `${x}px`);
  constellation.style.setProperty('--parallax-y', `${y}px`);
});

switcher.addEventListener('pointerleave', () => {
  constellation.style.setProperty('--parallax-x', '0px');
  constellation.style.setProperty('--parallax-y', '0px');
});

function createParticles() {
  const count = Math.max(34, Math.min(84, Math.floor(width / 18)));
  const colors = ['115, 247, 228', '255, 233, 132', '255, 87, 79', '180, 157, 213'];

  particles = Array.from({ length: count }, (_, index) => ({
    x: Math.random() * width,
    y: Math.random() * height,
    radius: Math.random() * 1.1 + .2,
    alpha: Math.random() * .2 + .035,
    phase: Math.random() * Math.PI * 2,
    speed: Math.random() * .00018 + .00004,
    drift: Math.random() * 9 + 3,
    color: colors[index % colors.length]
  }));
}

function resizeCanvas() {
  width = window.innerWidth;
  height = window.innerHeight;
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(width * pixelRatio);
  canvas.height = Math.floor(height * pixelRatio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  createParticles();
  drawAtmosphere(performance.now(), false);
}

function drawAtmosphere(time, schedule = true) {
  animationFrame = null;
  context.clearRect(0, 0, width, height);

  particles.forEach((particle) => {
    const pulse = .55 + Math.sin(time * particle.speed + particle.phase) * .45;
    const x = particle.x + Math.sin(time * .000035 + particle.phase) * particle.drift;
    const y = particle.y + Math.cos(time * .000028 + particle.phase) * particle.drift;
    context.beginPath();
    context.fillStyle = `rgba(${particle.color}, ${particle.alpha * pulse})`;
    context.arc(x, y, particle.radius, 0, Math.PI * 2);
    context.fill();
  });

  if (motionEnabled && schedule) animationFrame = requestAnimationFrame(drawAtmosphere);
}

window.addEventListener('resize', resizeCanvas);
reduceMotion.addEventListener('change', (event) => {
  if (event.matches) {
    motionEnabled = false;
    syncMotionControl();
  }
});

resizeCanvas();
syncMotionControl();
