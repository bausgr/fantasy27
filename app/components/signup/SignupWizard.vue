<script setup lang="ts">
// The sign-up steps (Account → About you → Favourite team → Review), for email and for Google sign-ups.
// Validates each step with the server's own Zod schemas and emits the whole sign-up once, from the review step.
// The page sends it and passes any server error back in `serverError`.
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import type { z } from 'zod';
import { googleCompleteSchema, profileFields, signupSchema, type GoogleCompleteInput, type SignupInput } from '@shared/accounts';
import FormAlert from '../FormAlert.vue';
import GoogleButton from '../GoogleButton.vue';
import AboutStep from './AboutStep.vue';
import AccountStep from './AccountStep.vue';
import ReviewStep from './ReviewStep.vue';
import TeamStep from './TeamStep.vue';
import type { PublicTeam } from '~/types/api';
import { apiFieldErrors, errorSummary, focusFirstInvalid, zodFieldErrors, type FieldErrors } from '~/utils/form-errors';
import { emptyDraft, loadDraft, saveDraft, type SignupDraft, type SignupMode } from '~/utils/signup-draft';

const props = defineProps<{
  mode: SignupMode;
  teams: PublicTeam[];
  teamsError?: string;
  googleEnabled?: boolean;
  submitting?: boolean;
  /** Names and the locked email from Google (Google sign-up only). */
  prefill?: { firstName: string; lastName: string; email: string };
  serverError?: { message: string; fields: Record<string, string[] | undefined> } | null;
}>();
const emit = defineEmits<{ submit: [payload: SignupInput | GoogleCompleteInput] }>();

const STEPS = ['Account', 'About you', 'Favourite team', 'Review'];
const google = computed(() => props.mode === 'google');
const titles = computed(() => [google.value ? 'Finish your account' : 'Create your account', 'Tell us about you', 'Choose your favourite team', 'Check your details']);
const buttons = computed(() => ['Continue', 'Next', 'Review', google.value ? 'Create account' : 'Finish']);

const step = ref(0);
const draft = ref<SignupDraft>(emptyDraft());
const errors = ref<FieldErrors>({});
const formError = ref('');
const heading = useTemplateRef<HTMLHeadingElement>('heading');
const form = useTemplateRef<HTMLFormElement>('form');

/** Which step edits each field (server errors jump there). */
const STEP_OF: Record<string, number> = {
  firstName: 0, lastName: 0, email: 0, countryCode: 0, password: 0, repeat: 0, terms: 0, marketingOptIn: 0,
  dateOfBirth: 1, city: 1, favouriteTeamCode: 2,
};

const stepSchemas = computed<z.ZodType[]>(() => [
  google.value
    ? googleCompleteSchema.pick({ firstName: true, lastName: true, countryCode: true, terms: true })
    : signupSchema.pick({ firstName: true, lastName: true, email: true, countryCode: true, password: true, terms: true }),
  profileFields.pick({ dateOfBirth: true, city: true }),
  profileFields.pick({ favouriteTeamCode: true }),
]);

function payloadInput() {
  const { password: _password, repeat: _repeat, email: _email, ...profile } = draft.value;
  return google.value ? profile : { ...profile, email: draft.value.email, password: draft.value.password };
}

onMounted(() => {
  Object.assign(draft.value, loadDraft(props.mode));
  if (props.prefill) {
    draft.value.email = props.prefill.email;
    if (!draft.value.firstName) draft.value.firstName = props.prefill.firstName;
    if (!draft.value.lastName) draft.value.lastName = props.prefill.lastName;
  }
  watch(draft, () => saveDraft(props.mode, draft.value), { deep: true });
});

async function goTo(next: number) {
  step.value = next;
  await nextTick();
  heading.value?.focus();
}

async function showErrors(found: FieldErrors, message?: string) {
  errors.value = found;
  formError.value = message ?? errorSummary(found);
  await nextTick();
  focusFirstInvalid(form.value);
}

function validateStep(index: number): FieldErrors {
  if (index > 2) return {};
  const result = stepSchemas.value[index]!.safeParse(payloadInput());
  const found = result.success ? {} : zodFieldErrors(result.error);
  if (index === 0 && !google.value && !found.password) {
    if (!draft.value.repeat) found.repeat = 'Repeat your password.';
    else if (draft.value.repeat !== draft.value.password) found.repeat = 'The passwords do not match.';
  }
  return found;
}

async function onSubmit() {
  errors.value = {};
  formError.value = '';
  if (step.value < 3) {
    const found = validateStep(step.value);
    if (Object.keys(found).length) return showErrors(found);
    return goTo(step.value + 1);
  }
  // Review: check every step again (after a reload the password is gone, for one).
  for (const index of [0, 1, 2]) {
    const found = validateStep(index);
    if (Object.keys(found).length) {
      await goTo(index);
      return showErrors(found);
    }
  }
  const result = (google.value ? googleCompleteSchema : signupSchema).safeParse(payloadInput());
  if (!result.success) return showErrors(zodFieldErrors(result.error));
  emit('submit', result.data as SignupInput | GoogleCompleteInput);
}

watch(
  () => props.serverError,
  async (error) => {
    if (!error) return;
    const found = apiFieldErrors(error.fields);
    const keys = Object.keys(found);
    if (!keys.length) {
      formError.value = error.message;
      return;
    }
    await goTo(Math.min(...keys.map((key) => STEP_OF[key] ?? 3)));
    await showErrors(found);
  },
);
</script>

<template>
  <div>
    <ol class="grid grid-cols-4 gap-1 mb-8" aria-label="Sign-up steps">
      <li v-for="(label, i) in STEPS" :key="label" class="step" :class="{ done: i < step }" :aria-current="i === step ? 'step' : undefined">
        <span class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
          <span class="step-num w-8 h-8 shrink-0 grid place-items-center display font-extrabold bg-(--panel-2) text-(--muted)">{{ i < step ? '✓' : i + 1 }}</span>
          <span class="text-xs sm:text-sm font-semibold" :class="i === step ? '' : 'text-(--muted)'">
            {{ label }}<span class="sr-only">{{ i < step ? ', done' : i === step ? ', current step' : '' }}</span>
          </span>
        </span>
        <span class="block h-1 mt-2" :class="i <= step ? 'bg-(--orange)' : 'bg-(--panel-2)'" aria-hidden="true"></span>
      </li>
    </ol>

    <p class="text-sm text-(--muted) font-semibold">Step {{ step + 1 }} of 4</p>
    <h1 id="signup-title" ref="heading" tabindex="-1" class="display font-bold text-4xl md:text-5xl leading-none mt-1 mb-6">{{ titles[step] }}</h1>

    <div v-if="step === 0 && !google && googleEnabled" class="grid gap-4 mb-4">
      <GoogleButton />
      <p class="or">or sign up with email</p>
    </div>

    <form ref="form" class="grid gap-4" novalidate aria-labelledby="signup-title" @submit.prevent="onSubmit">
      <FormAlert :message="formError" />
      <AccountStep v-if="step === 0" v-model:draft="draft" :mode="mode" :errors="errors" />
      <AboutStep v-else-if="step === 1" v-model:draft="draft" :errors="errors" />
      <TeamStep v-else-if="step === 2" v-model:draft="draft" :errors="errors" :teams="teams" :teams-error="teamsError" />
      <ReviewStep v-else :draft="draft" :teams="teams" @edit="goTo" />
      <div class="flex gap-3 mt-2">
        <button v-if="step > 0" type="button" class="btn btn-ghost" :disabled="submitting" @click="goTo(step - 1)">Back</button>
        <button type="submit" class="btn btn-orange tag !min-h-12 text-xl flex-1" :disabled="submitting">
          {{ submitting ? 'Creating account…' : buttons[step] }}
        </button>
      </div>
    </form>
  </div>
</template>
