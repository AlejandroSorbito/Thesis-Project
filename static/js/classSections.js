// Class sections (supabase/class_sections.sql), shared by the admin dashboard
// (any school) and the principal dashboard (their own school).
//
// ClassSections.mount({...}) wires an "add section" form and a sections table:
//   form, gradeSelect, nameInput, yearInput, modelInput (optional), tableBody,
//   getSchool()      -> { schoolId, label } of the school being managed, or null
//   onChange(list)   -> called with the current school year's sections after every load

(function () {
    const db = () => window.supabaseClient;

    const modelFor = (grade) => (Number(grade) <= 3 ? 'Self-Contained Advisory' : 'Departmentalized Delivery');

    function problemText(error) {
        const message = error?.message || '';
        if (/duplicate key|class_sections_unique_name/i.test(message)) {
            return 'That section already exists for this grade and school year.';
        }
        if (/class_sections|relation .* does not exist|schema cache/i.test(message)) {
            return 'Sections are not set up yet. Run supabase/class_sections.sql in the Supabase SQL editor.';
        }
        if (/row-level security|permission denied/i.test(message)) {
            return 'You can only manage the sections of your own school.';
        }
        return message || 'Something went wrong. Please try again.';
    }

    async function list(schoolId, schoolYear) {
        const { data, error } = await db()
            .from('class_sections')
            .select('id, school_id, school_year, grade_level, section_name, created_at')
            .eq('school_id', schoolId)
            .eq('school_year', schoolYear)
            .order('grade_level', { ascending: true });
        if (error) return { sections: [], error };
        const sections = (data || []).sort((a, b) => a.grade_level - b.grade_level || a.section_name.localeCompare(b.section_name));
        return { sections, error: null };
    }

    function messageRow(tableBody, text, colour = '#64748b') {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 4;
        cell.style.cssText = `text-align:center; color:${colour}; padding:1.5rem;`;
        cell.textContent = text;
        row.appendChild(cell);
        tableBody.replaceChildren(row);
    }

    function mount(options) {
        const { form, gradeSelect, nameInput, yearInput, modelInput, tableBody, getSchool, onChange } = options;
        const noSchoolText = options.noSchoolText || 'Choose a school to see its sections.';
        if (!form || !tableBody) return { reload() {} };

        const schoolYear = () => window.normaliseSchoolYear?.(yearInput?.value) || window.currentSchoolYear();
        if (yearInput && !yearInput.value) yearInput.value = window.currentSchoolYear();

        const showModel = () => {
            if (modelInput && gradeSelect) modelInput.value = `${modelFor(gradeSelect.value)} (Grade ${gradeSelect.value})`;
        };
        gradeSelect?.addEventListener('change', showModel);
        showModel();

        let reloadId = 0; // a slow answer for an earlier school or year is ignored
        async function reload() {
            const id = ++reloadId;
            const school = getSchool();
            if (!school) {
                messageRow(tableBody, noSchoolText);
                onChange?.([], null);
                return;
            }
            messageRow(tableBody, 'Loading sections...');
            const year = schoolYear();
            const { sections, error } = await list(school.schoolId, year);
            if (id !== reloadId) return;
            if (error) {
                console.error('Could not load sections:', error.message);
                messageRow(tableBody, problemText(error), '#b91c1c');
                onChange?.([], error);
                return;
            }
            onChange?.(sections, null);
            if (!sections.length) {
                messageRow(tableBody, `No sections recorded for ${school.label} in school year ${year} yet.`);
                return;
            }
            tableBody.replaceChildren();
            sections.forEach((section) => {
                const row = document.createElement('tr');
                const grade = document.createElement('td');
                const strong = document.createElement('strong');
                strong.textContent = `Grade ${section.grade_level}`;
                grade.appendChild(strong);
                const name = document.createElement('td');
                name.textContent = section.section_name;
                const model = document.createElement('td');
                const badge = document.createElement('span');
                badge.className = 'badge-status-active';
                badge.textContent = modelFor(section.grade_level);
                model.appendChild(badge);
                const action = document.createElement('td');
                action.className = 'section-actions';
                const edit = document.createElement('button');
                edit.type = 'button';
                edit.className = 'section-edit-btn';
                edit.textContent = 'Edit';
                edit.setAttribute('aria-label', `Edit Grade ${section.grade_level} - ${section.section_name}`);
                edit.addEventListener('click', () => editSection(section, row));
                action.appendChild(edit);
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'section-remove-btn';
                remove.textContent = 'Remove';
                remove.setAttribute('aria-label', `Remove Grade ${section.grade_level} - ${section.section_name}`);
                remove.addEventListener('click', () => removeSection(section, remove));
                action.appendChild(remove);
                row.append(grade, name, model, action);
                tableBody.appendChild(row);
            });
        }

        // Turns the row into a grade list and a name box, with Save and Cancel.
        function editSection(section, row) {
            const grade = document.createElement('select');
            grade.setAttribute('aria-label', 'Grade level');
            for (let g = 1; g <= 6; g += 1) grade.add(new Option(`Grade ${g}`, g));
            grade.value = String(section.grade_level);
            const name = document.createElement('input');
            name.type = 'text';
            name.maxLength = 60;
            name.value = section.section_name;
            name.setAttribute('aria-label', 'Section name');
            [grade, name].forEach((field) => { field.className = 'section-edit-field'; });

            const save = document.createElement('button');
            save.type = 'button';
            save.className = 'section-edit-btn';
            save.textContent = 'Save';
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'section-edit-btn';
            cancel.textContent = 'Cancel';

            const [gradeCell, nameCell, , actionCell] = row.cells;
            gradeCell.replaceChildren(grade);
            nameCell.replaceChildren(name);
            actionCell.replaceChildren(save, cancel);
            name.focus();

            const submit = async () => {
                const newName = name.value.trim().replace(/\s+/g, ' ');
                if (!newName) {
                    await window.showMessage('Enter the section name.');
                    name.focus();
                    return;
                }
                save.disabled = true;
                const { data, error } = await db().from('class_sections')
                    .update({ grade_level: Number(grade.value), section_name: newName })
                    .eq('id', section.id)
                    .select('id');
                if (error || !data?.length) {
                    save.disabled = false;
                    await window.showMessage(`The section could not be changed. ${error ? problemText(error) : 'You can only manage the sections of your own school.'}`);
                    return;
                }
                window.logActivity?.('section.edit', `Grade ${section.grade_level} - ${section.section_name} to Grade ${grade.value} - ${newName} (${section.school_year})`);
                await reload();
            };
            save.addEventListener('click', submit);
            cancel.addEventListener('click', reload);
            name.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') submit();
                if (event.key === 'Escape') reload();
            });
        }

        async function removeSection(section, button) {
            if (!await window.askConfirm(`Remove Grade ${section.grade_level} - ${section.section_name} (${section.school_year})?`, { confirmLabel: 'Remove', danger: true })) return;
            button.disabled = true;
            const { error } = await db().from('class_sections').delete().eq('id', section.id);
            if (error) {
                button.disabled = false;
                await window.showMessage(`The section could not be removed. ${problemText(error)}`);
                return;
            }
            window.logActivity?.('section.remove', `Grade ${section.grade_level} - ${section.section_name} (${section.school_year})`);
            await reload();
        }

        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            const school = getSchool();
            if (!school) {
                await window.showMessage('Choose the school to add the section to first.');
                return;
            }
            const name = nameInput.value.trim().replace(/\s+/g, ' ');
            const grade = Number(gradeSelect.value);
            const year = schoolYear();
            if (!name) {
                await window.showMessage('Enter the section name.');
                nameInput.focus();
                return;
            }
            if (!/^\d{4}-\d{4}$/.test(year)) {
                await window.showMessage('Enter the school year like 2026-2027.');
                yearInput?.focus();
                return;
            }
            const submit = form.querySelector('[type="submit"]');
            if (submit) submit.disabled = true;
            try {
                const { error } = await db().from('class_sections').insert({
                    school_id: school.schoolId,
                    school_year: year,
                    grade_level: grade,
                    section_name: name
                });
                if (error) {
                    await window.showMessage(`The section could not be added. ${problemText(error)}`);
                    return;
                }
                window.logActivity?.('section.add', `Grade ${grade} - ${name} (${year}), ${school.label}`);
                nameInput.value = '';
                await reload();
            } finally {
                if (submit) submit.disabled = false;
            }
        });

        yearInput?.addEventListener('change', () => {
            const normalised = window.normaliseSchoolYear?.(yearInput.value);
            if (normalised) yearInput.value = normalised;
            reload();
        });

        return { reload, schoolYear };
    }

    window.ClassSections = { list, mount, modelFor, problemText };
})();
