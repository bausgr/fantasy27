// Page meta read by the auth layout: which court panel to show next to the form.
declare module '#app' {
  interface PageMeta {
    authPanel?: 'signin' | 'signup' | 'recover';
  }
}

export {};
