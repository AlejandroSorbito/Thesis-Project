// Message and confirmation boxes, used instead of the browser's alert/confirm.
//
//   await showMessage('Saved.')                         closes with OK
//   if (await askConfirm('Delete this?')) { ... }       true only for the confirm button
//
// Built on <dialog>, so it sits above other modals, keeps focus inside and
// closes with Esc (which counts as Cancel). Text is never treated as HTML.

(function () {
    const STYLE = `
        .kdl-dialog { border: none; border-radius: 14px; padding: 0; width: min(440px, calc(100vw - 2rem)); margin: auto;
            color: #0f172a; background: #fff; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.28); font-family: inherit; }
        .kdl-dialog::backdrop { background: rgba(15, 23, 42, 0.5); }
        .kdl-dialog-body { padding: 1.5rem 1.5rem 1.1rem; margin: 0; font-size: 0.95rem; line-height: 1.55;
            white-space: pre-line; overflow-wrap: anywhere; max-height: 60vh; overflow-y: auto; }
        .kdl-dialog-actions { display: flex; justify-content: flex-end; gap: 0.6rem; padding: 0 1.5rem 1.25rem; }
        .kdl-dialog-actions button { font: inherit; font-size: 0.88rem; font-weight: 600; border-radius: 8px;
            padding: 0.55rem 1.1rem; cursor: pointer; border: 1px solid #cbd5e1; background: #fff; color: #334155; }
        .kdl-dialog-actions button:focus-visible { outline: 3px solid #93c5fd; outline-offset: 1px; }
        .kdl-dialog-actions .kdl-primary { background: #0038a8; border-color: #0038a8; color: #fff; }
        .kdl-dialog-actions .kdl-danger { background: #c8102e; border-color: #c8102e; color: #fff; }`;

    function open(text, buttons) {
        if (!document.getElementById('kdlDialogStyle')) {
            const style = document.createElement('style');
            style.id = 'kdlDialogStyle';
            style.textContent = STYLE;
            document.head.appendChild(style);
        }
        return new Promise((resolve) => {
            const before = document.activeElement;
            const dialog = document.createElement('dialog');
            dialog.className = 'kdl-dialog';
            const body = document.createElement('p');
            body.className = 'kdl-dialog-body';
            body.id = `kdlDialogText${Date.now()}${document.querySelectorAll('.kdl-dialog').length}`;
            body.textContent = String(text ?? '');
            dialog.setAttribute('aria-labelledby', body.id);
            const actions = document.createElement('div');
            actions.className = 'kdl-dialog-actions';

            const finish = (value) => {
                dialog.remove();
                before?.focus?.();
                resolve(value);
            };
            buttons.forEach(({ label, value, css, focus }) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = label;
                if (css) button.className = css;
                if (focus) button.autofocus = true;
                button.addEventListener('click', () => finish(value));
                actions.appendChild(button);
            });
            dialog.append(body, actions);
            dialog.addEventListener('cancel', (event) => {
                event.preventDefault();
                finish(false);
            });
            // Esc belongs to this box, not to a modal open behind it.
            dialog.addEventListener('keydown', (event) => event.stopPropagation());
            document.body.appendChild(dialog);
            dialog.showModal();
        });
    }

    window.showMessage = (text) => open(text, [{ label: 'OK', value: true, css: 'kdl-primary', focus: true }]);

    window.askConfirm = (text, { confirmLabel = 'Continue', cancelLabel = 'Cancel', danger = false } = {}) => open(text, [
        { label: cancelLabel, value: false, focus: danger },
        { label: confirmLabel, value: true, css: danger ? 'kdl-danger' : 'kdl-primary', focus: !danger }
    ]);
})();
