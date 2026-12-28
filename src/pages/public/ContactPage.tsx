import { useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';

type TopicValue = 'early_access' | 'studio_plan' | 'technical' | 'general';

interface FormState {
  name: string;
  email: string;
  company: string;
  topic: TopicValue;
  message: string;
}

const INITIAL_FORM: FormState = {
  name: '',
  email: '',
  company: '',
  topic: 'early_access',
  message: '',
};

export function ContactPage() {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<{
    referenceId: string;
    storedIn: string;
  } | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setSubmitting(true);

    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const payload = await response.json();

      if (!response.ok || !payload.ok) {
        setError(payload.error || 'Please review your details and try again.');
        if (payload.fieldErrors) setFieldErrors(payload.fieldErrors);
        return;
      }

      setConfirmation({
        referenceId: payload.referenceId,
        storedIn: payload.storedIn,
      });
      setForm(INITIAL_FORM);
    } catch {
      setError('Network error while submitting the form. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">Contact</p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
            Ask about early access or studio onboarding
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
            Share the YouTube and Instagram channels you manage, your historical reporting goals, or technical questions about our roadmap.
          </p>
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-sm text-slate-600 dark:text-slate-400">
            <p className="font-medium text-slate-900 dark:text-slate-100">Submission storage</p>
            <p className="leading-relaxed">
              Inquiries are validated server-side via <span className="font-mono text-xs">/api/contact</span> and persisted to MongoDB Atlas when <span className="font-mono text-xs">MONGODB_URI</span> is configured.
            </p>
          </div>
        </div>

        <div className="lg:col-span-7">
          {confirmation ? (
            <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-4">
              <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  Inquiry received
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Reference ID:{' '}
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {confirmation.referenceId}
                </span>
                .{' '}
                {confirmation.storedIn === 'mongodb'
                  ? 'Saved directly to your MongoDB Atlas database.'
                  : 'Handled in preview mode because MONGODB_URI is not configured yet.'}
              </p>
              <button
                type="button"
                onClick={() => setConfirmation(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 transition-colors"
              >
                Send another message
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              noValidate
              className="p-6 sm:p-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-5"
            >
              {error && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="contact-name" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                    Full name
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Alex Rivera"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                  {fieldErrors.name && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.name}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="contact-email" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                    Email address
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="alex@studio.example"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                  {fieldErrors.email && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.email}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="contact-company" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                    Channel or studio (optional)
                  </label>
                  <input
                    id="contact-company"
                    type="text"
                    value={form.company}
                    onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))}
                    placeholder="Rivera Media"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="contact-topic" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                    Topic
                  </label>
                  <select
                    id="contact-topic"
                    value={form.topic}
                    onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value as TopicValue }))}
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white"
                  >
                    <option value="early_access">Early access</option>
                    <option value="studio_plan">Team &amp; multi-channel inquiry</option>
                    <option value="technical">Technical question</option>
                    <option value="general">General feedback</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="contact-message" className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                  Message
                </label>
                <textarea
                  id="contact-message"
                  rows={4}
                  required
                  value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                  placeholder="Tell us how many YouTube or Instagram profiles you plan to track..."
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-slate-900 dark:text-white placeholder:text-slate-400 resize-y"
                />
                {fieldErrors.message && (
                  <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.message}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-6 py-2.5 text-sm font-medium rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
              >
                {submitting ? 'Sending...' : 'Send inquiry'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
