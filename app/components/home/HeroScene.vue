<!--
  The background of Home's hero: the court first, then the 3D map of Europe once it has loaded (utils/hero-scene.ts).
  The court stays without 3D or when loading fails. Decorative, but it moves without end, so it has a pause button (WCAG 2.2.2).
-->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import CourtLines from '~/components/CourtLines.vue';
import { useMediaQuery } from '~/composables/useMediaQuery';
import type { HeroScene } from '~/utils/hero-scene';

const { boxes } = defineProps<{
  /** The id of the heading above the team boxes: the map goes beside or above it. */
  boxes: string;
}>();

const canvas = useTemplateRef('canvas');
const state = ref<'court' | 'loading' | 'scene'>('court');
const paused = ref(false);
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

let scene: HeroScene | null = null;
let frame = 0;
let last = 0;
let onScreen = true;
let gone = false;
let cancelLoad = () => {};
let stopWatching = () => {};

function tick(now: number) {
  scene?.draw(last ? Math.min(0.05, (now - last) / 1000) : 0);
  last = now;
  frame = requestAnimationFrame(tick);
}

/** Runs or stops the loop; a stopped scene keeps its last picture. */
function update() {
  cancelAnimationFrame(frame);
  last = 0;
  if (!scene) return;
  if (reducedMotion.value) scene.drawStill();
  else if (!paused.value && onScreen && !document.hidden) frame = requestAnimationFrame(tick);
}
watch([paused, reducedMotion], update);

function resize(hero: HTMLElement) {
  if (!scene) return;
  const area = hero.getBoundingClientRect();
  const heading = document.getElementById(boxes)?.getBoundingClientRect() ?? area;
  const boxesLeft = heading.left - area.left;
  scene.resize(area.width, area.height, Math.min(window.devicePixelRatio || 1, 1.75), {
    wide: boxesLeft > 300,
    boxesLeft,
    boxesTop: heading.top - area.top,
  });
  if (reducedMotion.value) scene.drawStill();
  else scene.draw(0);
}

/** Back to the court, everything released. */
function drop() {
  cancelAnimationFrame(frame);
  stopWatching();
  stopWatching = () => {};
  scene?.dispose();
  scene = null;
  state.value = 'court';
}

async function load() {
  try {
    const { createHeroScene } = await import('~/utils/hero-scene');
    if (gone) return;
    state.value = 'loading';
    await nextTick();
    const element = canvas.value;
    const hero = element?.closest('section');
    if (gone || !element || !hero) return;
    scene = createHeroScene(element);
    if (!scene) return drop();

    const seen = new IntersectionObserver((entries) => {
      onScreen = entries.at(-1)?.isIntersecting ?? true;
      update();
    });
    const sized = new ResizeObserver(() => resize(hero));
    stopWatching = () => {
      seen.disconnect();
      sized.disconnect();
      document.removeEventListener('visibilitychange', update);
      element.removeEventListener('webglcontextlost', drop);
    };
    seen.observe(hero);
    sized.observe(hero);
    document.addEventListener('visibilitychange', update);
    element.addEventListener('webglcontextlost', drop);

    resize(hero);
    state.value = 'scene';
    update();
  } catch {
    drop(); // Decorative: the court is enough.
  }
}

onMounted(() => {
  if (typeof window.WebGL2RenderingContext === 'undefined') return;
  // After the page itself is usable.
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(() => void load(), { timeout: 3000 });
    cancelLoad = () => window.cancelIdleCallback(id);
  } else {
    const id = window.setTimeout(() => void load(), 300);
    cancelLoad = () => window.clearTimeout(id);
  }
});
onBeforeUnmount(() => {
  gone = true;
  cancelLoad();
  drop();
});
</script>

<template>
  <CourtLines v-if="state !== 'scene'" />
  <div v-if="state !== 'court'" class="hero-scene" :class="{ 'hero-scene-ready': state === 'scene' }">
    <canvas ref="canvas" aria-hidden="true"></canvas>
  </div>
  <button
    v-if="state === 'scene' && !reducedMotion"
    type="button"
    class="hero-pause"
    :aria-label="paused ? 'Play background animation' : 'Pause background animation'"
    @click="paused = !paused"
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path :d="paused ? 'M7 4l13 8-13 8z' : 'M6 4h4v16H6zM14 4h4v16h-4z'" />
    </svg>
  </button>
</template>
