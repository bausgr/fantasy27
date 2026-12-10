import { cleanup } from '@testing-library/vue';
import { config } from '@vue/test-utils';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { defineComponent, h } from 'vue';

// Components run without the Nuxt runtime: NuxtLink becomes a plain link.
config.global.stubs = {
  NuxtLink: defineComponent({
    props: { to: { type: [String, Object], required: true } },
    setup: (props, { slots }) => () => h('a', { href: typeof props.to === 'string' ? props.to : '#' }, slots.default?.()),
  }),
};

// jsdom has no modal dialogs.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

/** One MSW server for all app tests; each test adds its handlers with server.use(). */
export const server = setupServer();

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  sessionStorage.clear();
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});
afterAll(() => server.close());

/** Absolute API URL (the client resolves paths against the page origin). */
export const url = (path: string) => new URL(path, window.location.origin).toString();
export const CSRF = 'c'.repeat(43);
