/** Admin sign-in, forgot-password and reset-password pages. */
import { getSupabase, getAdminConfig } from "./core.js";

function show(box, message, tone = "error") {
  if (!box) return;
  box.textContent = message;
  box.dataset.tone = tone;
  box.hidden = !message;
}

function safeNext() {
  const next = new URLSearchParams(location.search).get("next") || "/admin/";
  // Only allow same-site admin paths (no open redirect).
  return /^\/admin(\/[A-Za-z0-9/_?=&%.-]*)?$/.test(next) && !next.startsWith("//") ? next : "/admin/";
}

// ----------------------------------------------------------------- login
const loginForm = document.querySelector("[data-login-form]");
if (loginForm) {
  const alertBox = document.querySelector("[data-login-alert]");
  const forgotForm = document.querySelector("[data-forgot-form]");
  const submit = loginForm.querySelector("[data-login-submit]");

  // Supabase Auth sends reset emails itself; never offer it while emails are mocked.
  getAdminConfig()
    .then((cfg) => {
      if (cfg.passwordResetEnabled === false) {
        const forgot = document.querySelector("[data-forgot]");
        forgot.hidden = true;
        const text =
          cfg.passwordResetUnavailableReason === "mock"
            ? "Password reset is unavailable in mock email mode (it would send a real Supabase email)."
            : "Password reset by email is not available yet (email setup pending). Ask the system administrator for a new temporary password.";
        const hint = document.createElement("p");
        hint.className = "adm-hint";
        hint.dataset.resetDisabled = "";
        hint.textContent = text;
        forgot.after(hint);
      }
    })
    .catch(() => {});

  getSupabase()
    .then(async (supabase) => {
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        const ok = await fetch("/api/admin-me", { headers: { Authorization: `Bearer ${data.session.access_token}` } });
        if (ok.ok) location.replace(safeNext());
      }
    })
    .catch(() => show(alertBox, "The admin portal is not configured yet. Contact the site administrator."));

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    show(alertBox, "");
    const email = loginForm.email.value.trim();
    const password = loginForm.password.value;
    if (!email || !password) return show(alertBox, "Enter your email and password.");
    submit.disabled = true;
    submit.textContent = "Signing in…";
    try {
      const supabase = await getSupabase();
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session) {
        show(alertBox, "Incorrect email or password.");
        return;
      }
      const me = await fetch("/api/admin-me", { headers: { Authorization: `Bearer ${data.session.access_token}` } });
      if (!me.ok) {
        await supabase.auth.signOut();
        show(alertBox, "This account is not authorised to use the admin dashboard.");
        return;
      }
      location.replace(safeNext());
    } catch {
      show(alertBox, "Sign-in is temporarily unavailable. Please try again.");
    } finally {
      submit.disabled = false;
      submit.textContent = "Sign in";
      loginForm.password.value = "";
    }
  });

  document.querySelector("[data-forgot]")?.addEventListener("click", () => {
    loginForm.hidden = true;
    forgotForm.hidden = false;
    document.querySelector("[data-forgot]").hidden = true;
    forgotForm.email.value = loginForm.email.value;
    forgotForm.email.focus();
  });
  forgotForm?.querySelector("[data-back-to-login]")?.addEventListener("click", () => {
    loginForm.hidden = false;
    forgotForm.hidden = true;
    document.querySelector("[data-forgot]").hidden = false;
  });
  forgotForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = forgotForm.email.value.trim();
    if (!email) return;
    try {
      const supabase = await getSupabase();
      await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/admin/reset-password/` });
    } catch {
      /* same message either way: do not reveal whether the account exists */
    }
    loginForm.hidden = false;
    forgotForm.hidden = true;
    document.querySelector("[data-forgot]").hidden = false;
    show(alertBox, "If that email belongs to an administrator, a password reset link has been sent.", "info");
  });
}

// ----------------------------------------------------------------- reset password
const resetForm = document.querySelector("[data-reset-form]");
if (resetForm) {
  const alertBox = document.querySelector("[data-reset-alert]");
  const waiting = document.querySelector("[data-reset-waiting]");

  getSupabase().then(async (supabase) => {
    const ready = () => {
      waiting.hidden = true;
      resetForm.hidden = false;
      resetForm.querySelector("#new-password").focus();
    };
    supabase.auth.onAuthStateChange((event, session) => {
      if ((event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") && session) ready();
    });
    const { data } = await supabase.auth.getSession();
    if (data.session) ready();
    else
      setTimeout(async () => {
        const again = await supabase.auth.getSession();
        if (!again.data.session) {
          waiting.hidden = true;
          show(alertBox, "This reset link is invalid or has expired. Request a new one from the sign-in page.");
        }
      }, 2500);

    resetForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = resetForm.querySelector("#new-password").value;
      const confirm = resetForm.querySelector("#confirm-password").value;
      if (pw.length < 12) return show(alertBox, "Use at least 12 characters.");
      if (pw !== confirm) return show(alertBox, "The passwords do not match.");
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) return show(alertBox, error.message || "Could not update the password.");
      show(alertBox, "Password updated. Redirecting to the dashboard…", "info");
      setTimeout(() => location.replace("/admin/"), 1200);
    });
  }).catch(() => show(alertBox, "The admin portal is not configured yet."));
}
