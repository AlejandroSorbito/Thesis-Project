// Turns a long dropdown into one you can type in. Add data-searchable to a
// <select> (its value, if any, is the hint shown in the empty box), or call
// window.makeSearchable(select) for one made by a script.
//
// The <select> stays in the page, hidden, and still holds the value: code can
// keep reading and setting its value and options and listening for "change".

(function () {
    const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    const nativeIndex = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
    // "Pena" finds "Peña"
    const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    let count = 0;

    function makeSearchable(select) {
        if (!select || select.dataset.searchableReady) return;
        select.dataset.searchableReady = 'true';
        count += 1;
        const baseId = select.id || `searchable-${count}`;

        const wrapper = document.createElement('div');
        wrapper.className = 'search-select';
        const input = document.createElement('input');
        input.type = 'text';
        input.id = `${baseId}-search`;
        input.className = `${select.className} search-select__input`.trim();
        input.autocomplete = 'off';
        input.spellcheck = false;
        const list = document.createElement('div');
        list.className = 'search-select__list';
        list.id = `${baseId}-list`;
        list.setAttribute('role', 'listbox');
        list.hidden = true;
        const arrow = document.createElement('i');
        arrow.className = 'fas fa-chevron-down search-select__arrow';
        arrow.setAttribute('aria-hidden', 'true');

        Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': list.id })
            .forEach(([name, value]) => input.setAttribute(name, value));
        ['aria-label', 'aria-describedby', 'title'].forEach((name) => {
            if (select.hasAttribute(name)) input.setAttribute(name, select.getAttribute(name));
        });
        select.getRootNode().querySelectorAll('label[for]').forEach((label) => {
            if (label.htmlFor === select.id) label.htmlFor = input.id;
        });

        select.replaceWith(wrapper);
        wrapper.append(select, input, arrow, list);
        select.classList.add('search-select__native');
        select.tabIndex = -1;
        select.setAttribute('aria-hidden', 'true');
        // A hidden field can't show "please fill this in", so the text box asks instead.
        if (select.required) {
            select.required = false;
            input.required = true;
        }

        let typed = false;   // the text box holds a search, not the chosen option
        let active = -1;     // highlighted row

        const chosen = () => select.options[nativeIndex.get.call(select)] || null;
        const rows = () => [...list.querySelectorAll('[role="option"]')];

        // Shows the chosen option in the text box.
        function showChosen() {
            typed = false;
            const option = chosen();
            input.value = option && option.value ? option.textContent.trim() : '';
            const empty = [...select.options].find((item) => !item.value);
            input.placeholder = select.dataset.searchable || (empty ? empty.textContent.trim() : 'Type to search...');
            input.disabled = select.disabled;
        }

        function highlight(index) {
            const items = rows();
            active = items.length ? (index + items.length) % items.length : -1;
            items.forEach((item, i) => item.classList.toggle('is-active', i === active));
            if (active < 0) input.removeAttribute('aria-activedescendant');
            else {
                input.setAttribute('aria-activedescendant', items[active].id);
                items[active].scrollIntoView?.({ block: 'nearest' });
            }
        }

        function drawList() {
            const words = typed ? plain(input.value).split(' ').filter(Boolean) : [];
            list.replaceChildren();
            const options = [...select.options];
            if (!options.some((option) => option.value && !option.disabled)) {
                // Only a message is in the list, such as "No other registered users found"
                addNote(options.slice(1).find((option) => option.disabled)?.textContent.trim() || 'Nothing to choose from yet.');
                return;
            }
            let heading = null;
            options.forEach((option, index) => {
                if (option.disabled) return;
                const group = option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : '';
                // A group's name counts too, so typing a town finds its schools.
                const text = plain(`${option.textContent} ${group}`);
                if (words.length && (!option.value || !words.every((word) => text.includes(word)))) return;
                if (group && group !== heading) {
                    const title = document.createElement('div');
                    title.className = 'search-select__group';
                    title.textContent = group;
                    list.append(title);
                }
                heading = group;
                const row = document.createElement('div');
                row.className = 'search-select__option';
                row.id = `${list.id}-${index}`;
                row.dataset.index = index;
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', String(option === chosen()));
                row.textContent = option.textContent.trim();
                list.append(row);
            });
            if (!rows().length) addNote('Nothing matches what you typed.');
        }

        function addNote(text) {
            const note = document.createElement('div');
            note.className = 'search-select__none';
            note.textContent = text;
            list.append(note);
        }

        function open() {
            if (input.disabled) return;
            drawList();
            list.hidden = false;
            input.setAttribute('aria-expanded', 'true');
            highlight(typed ? 0 : Math.max(0, rows().findIndex((row) => row.getAttribute('aria-selected') === 'true')));
        }

        function close() {
            list.hidden = true;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
        }

        function choose(index) {
            const changed = index !== nativeIndex.get.call(select);
            nativeIndex.set.call(select, index);
            showChosen();
            close();
            if (changed) {
                select.dispatchEvent(new Event('input', { bubbles: true }));
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        input.addEventListener('focus', () => { input.select(); open(); });
        input.addEventListener('click', () => { if (list.hidden) open(); });
        input.addEventListener('input', (event) => {
            event.stopPropagation(); // a search is not a change of value
            typed = true;
            open();
        });
        input.addEventListener('change', (event) => event.stopPropagation());
        input.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (list.hidden) open();
                else highlight(active + (event.key === 'ArrowDown' ? 1 : -1));
            } else if (event.key === 'Enter' && !list.hidden) {
                event.preventDefault(); // picks the option instead of sending the form
                const row = rows()[active];
                if (row) choose(Number(row.dataset.index));
            } else if (event.key === 'Escape' && !list.hidden) {
                event.stopPropagation(); // closes the list, not the window it is in
                showChosen();
                close();
            }
        });
        // Leaving without picking keeps the old choice, unless the whole name was
        // typed, or the box was emptied and "none" is a choice.
        input.addEventListener('blur', () => {
            close();
            if (!typed) return;
            const text = plain(input.value);
            const match = [...select.options].findIndex((option) => !option.disabled
                && (text ? plain(option.textContent) === text : !option.value));
            if (match >= 0) choose(match);
            else showChosen();
        });
        list.addEventListener('mousedown', (event) => event.preventDefault()); // keep the focus in the box
        list.addEventListener('click', (event) => {
            const row = event.target.closest('[role="option"]');
            if (row) choose(Number(row.dataset.index));
        });

        // Keep up with code that changes the <select>.
        const follow = (name, native) => Object.defineProperty(select, name, {
            configurable: true,
            get() { return native.get.call(this); },
            set(value) { native.set.call(this, value); showChosen(); }
        });
        follow('value', nativeValue);
        follow('selectedIndex', nativeIndex);
        select.focus = () => input.focus();
        select.form?.addEventListener('reset', () => setTimeout(showChosen));
        new MutationObserver(() => {
            if (!typed) showChosen();
            if (!list.hidden) drawList();
        }).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'label'] });

        showChosen();
    }

    window.makeSearchable = makeSearchable;
    const start = () => document.querySelectorAll('select[data-searchable]').forEach(makeSearchable);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
