// "Set a new password" page, opened from the link in a password reset email.
// The link signs the person in, so the form only shows when that worked.

document.addEventListener('DOMContentLoaded', async () => {
    const MIN_LENGTH = 8;
    const form = document.getElementById('setupForm');
    const intro = document.getElementById('setupIntro');
    const passwordInput = document.getElementById('password');
    const confirmInput = document.getElementById('confirmPassword');
    const saveBtn = document.getElementById('savePasswordBtn');
    const strengthLabel = document.getElementById('strengthLabel');
    const bars = [...document.querySelectorAll('.strength-bar')];

    document.querySelectorAll('.password-toggle').forEach((button) => {
        button.addEventListener('click', () => {
            const field = document.getElementById(button.dataset.target);
            const show = field.type === 'password';
            field.type = show ? 'text' : 'password';
            button.setAttribute('aria-pressed', String(show));
            button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
            button.querySelector('i').className = `fas ${show ? 'fa-eye-slash' : 'fa-eye'}`;
        });
    });

    passwordInput.addEventListener('input', () => {
        const value = passwordInput.value;
        const longEnough = value.length >= MIN_LENGTH;
        const score = [longEnough, /[A-Z]/.test(value) && /[a-z]/.test(value), /[0-9]/.test(value), /[^A-Za-z0-9]/.test(value)].filter(Boolean).length;
        const [text, color] = !value ? ['Password strength', 'var(--text-muted, #64748b)']
            : !longEnough ? ['Too short', 'var(--accent-crimson, #C8102E)']
            : [['Weak', 'var(--accent-crimson, #C8102E)'], ['Fair', '#b45309'], ['Good', '#1d4ed8'], ['Strong', '#047857']][score - 1];
        bars.forEach((bar, index) => {
            bar.style.backgroundColor = value && index < (longEnough ? score : 1) ? color : 'var(--border-color, #cbd5e1)';
        });
        strengthLabel.textContent = text;
        strengthLabel.style.color = color;
    });

    // Without a working link there is no account to change.
    let email = null;
    if (!window.resetLinkFailed) {
        try {
            const { data } = await window.supabaseClient.auth.getSession();
            email = data?.session?.user?.email || null;
        } catch (err) {
            console.error('Could not check the reset link:', err);
        }
    }
    if (!email) {
        intro.textContent = 'This reset link has expired or was already used. Request a new one to set your password.';
        document.getElementById('newLinkNote').hidden = false;
        return;
    }
    intro.textContent = `Choose a new password for ${email}.`;
    form.hidden = false;

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const password = passwordInput.value;
        if (password.length < MIN_LENGTH) {
            await window.showMessage(`Your password must be at least ${MIN_LENGTH} characters long.`);
            return;
        }
        if (password !== confirmInput.value) {
            await window.showMessage('The two passwords do not match.');
            return;
        }

        saveBtn.disabled = true;
        try {
            const { error } = await window.supabaseClient.auth.updateUser({ password });
            if (error) throw error;
            await window.supabaseClient.auth.signOut();
            await window.showMessage('Your new password was saved. Sign in with it to continue.');
            window.location.href = 'login.html';
        } catch (err) {
            console.error('Could not save the new password:', err);
            await window.showMessage(`The password was not saved: ${err.message || 'network error'}`);
            saveBtn.disabled = false;
        }
    });
});
