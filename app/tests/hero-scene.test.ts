import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent } from 'vue';
import HeroScene from '~/components/home/HeroScene.vue';
import europe from '~/assets/europe-dots.json';
import { createHeroScene } from '~/utils/hero-scene';

vi.mock('~/utils/hero-scene', () => ({ createHeroScene: vi.fn() }));

const scene = { resize: vi.fn(), draw: vi.fn(), drawStill: vi.fn(), dispose: vi.fn() };
let frames: FrameRequestCallback[] = [];
let seen: (visible: boolean) => void = () => {};

/** Runs the next animation frame; false when the loop has stopped. */
function nextFrame(now: number) {
  const run = frames.shift();
  run?.(now);
  return run !== undefined;
}

const Hero = defineComponent({
  components: { HeroScene },
  template: '<section><HeroScene boxes="teams" /><h2 id="teams">Classic fantasy</h2></section>',
});
const court = (container: Element) => container.querySelector('svg.lines');
const pauseButton = () => screen.findByRole('button', { name: 'Pause background animation' });

beforeEach(() => {
  frames = [];
  vi.mocked(createHeroScene).mockReset().mockReturnValue(scene);
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.stubGlobal('requestIdleCallback', (run: () => void) => window.setTimeout(run, 0));
  vi.stubGlobal('cancelIdleCallback', (id: number) => window.clearTimeout(id));
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
        seen = (isIntersecting) => notify([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup(); // unmount while the stand-ins are still there
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('The 3D background of Home', () => {
  it('replaces the court once it has loaded, and moves', async () => {
    const { container } = render(Hero);
    expect(court(container)).not.toBeNull();
    await pauseButton();
    expect(court(container)).toBeNull();
    scene.draw.mockClear();
    expect(nextFrame(1000)).toBe(true);
    expect(nextFrame(1016)).toBe(true);
    expect(scene.draw).toHaveBeenLastCalledWith(0.016);
  });

  it('pauses and plays with its button', async () => {
    render(Hero);
    await fireEvent.click(await pauseButton());
    expect(nextFrame(1000)).toBe(false);
    await fireEvent.click(screen.getByRole('button', { name: 'Play background animation' }));
    expect(nextFrame(2000)).toBe(true);
  });

  it('stops while the hero is off screen', async () => {
    render(Hero);
    await pauseButton();
    seen(false);
    expect(nextFrame(1000)).toBe(false);
    seen(true);
    expect(nextFrame(2000)).toBe(true);
  });

  it('is a still picture without a button when motion is reduced', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    const { container } = render(Hero);
    await waitFor(() => expect(scene.drawStill).toHaveBeenCalled());
    await waitFor(() => expect(court(container)).toBeNull());
    expect(nextFrame(1000)).toBe(false);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the court without 3D, and does not load the scene', () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const idle = vi.fn();
    vi.stubGlobal('requestIdleCallback', idle);
    const { container } = render(Hero);
    expect(idle).not.toHaveBeenCalled();
    expect(court(container)).not.toBeNull();
  });

  it.each([
    ['the browser gives no 3D', () => null],
    ['the scene fails', () => { throw new Error('no 3D'); }],
  ])('keeps the court when %s', async (_name, create) => {
    vi.mocked(createHeroScene).mockImplementation(create);
    const { container } = render(Hero);
    await waitFor(() => expect(createHeroScene).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('canvas')).toBeNull());
    expect(court(container)).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('goes back to the court when the browser takes the 3D away', async () => {
    const { container } = render(Hero);
    await pauseButton();
    await fireEvent(container.querySelector('canvas')!, new Event('webglcontextlost'));
    expect(court(container)).not.toBeNull();
    expect(scene.dispose).toHaveBeenCalledOnce();
  });

  it('releases everything when the page is left', async () => {
    const { unmount } = render(Hero);
    await pauseButton();
    unmount();
    expect(scene.dispose).toHaveBeenCalledOnce();
    expect(nextFrame(1000)).toBe(false);
  });
});

describe('The map', () => {
  it('has whole x, y pairs and 14 cities', () => {
    expect(europe.dots.length % 2).toBe(0);
    expect(europe.dots.length).toBeGreaterThan(10_000);
    expect(new Set(europe.tour.map((city) => city.name)).size).toBe(14);
  });
});
