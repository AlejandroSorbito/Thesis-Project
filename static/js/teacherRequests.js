// Teacher requests on the teacher dashboard: leave requests and workload
// reallocation requests (moving one of the teacher's ancillary duties to a
// colleague). Requests are saved in teacher_requests
// (supabase/teacher_requests.sql); the principal of the teacher's school
// approves or declines them on the principal dashboard, and the teacher
// follows them in the My Requests table.
//
// Colleagues come from message_contacts() (supabase/message_contacts.sql):
// people at the teacher's own school.

(function () {
    const STATUS = {
        pending: { label: 'Waiting for principal', css: 'status-pending', icon: 'fa-hourglass-half' },
        approved: { label: 'Approved', css: 'status-confirmed', icon: 'fa-check' },
        declined: { label: 'Declined', css: 'status-declined', icon: 'fa-times' },
        cancelled: { label: 'Cancelled', css: 'status-cancelled', icon: 'fa-ban' }
    };
    const OTHER_DUTY = '__other__';

    let schoolPeoplePromise = null;
    let myDuties = [];

    const db = () => window.supabaseClient;
    const normalise = (value) => String(value || '').trim().toLowerCase();
    const personName = (person) => `${person.first_name || ''} ${person.last_name || ''}`.trim() || 'Unnamed teacher';
    const formatDate = (isoDate) => new Date(`${String(isoDate).slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const dateRange = (start, end) => (start === end ? formatDate(start) : `${formatDate(start)} to ${formatDate(end)}`);
    const dayCount = (start, end) => Math.round((new Date(`${end}T00:00:00`) - new Date(`${start}T00:00:00`)) / 86400000) + 1;
    // The teacher's workload right now, kept with the request so the principal
    // sees what it was when filed. Worked out by teacherDashboard.js on loading.
    const currentWorkloadText = () => {
        const workload = window.dashboardWorkload;
        return workload?.totalHours ? `${workload.totalHours.toFixed(1)} hrs (${workload.totalJDS.toFixed(1)} WLU)` : null;
    };

    // Friendly text for a failed request call.
    function problemText(error) {
        const message = error?.message || '';
        if (/teacher_requests|relation .* does not exist|schema cache/i.test(message)) {
            return 'Requests are not available yet: the requests table has not been set up in the database. Please tell your administrator.';
        }
        return message || 'Something went wrong. Please try again.';
    }

    // { userId, principals, teachers, error } for the signed-in teacher's school.
    function loadSchoolPeople() {
        if (!schoolPeoplePromise) {
            schoolPeoplePromise = (async () => {
                const { data: { session } } = await db().auth.getSession();
                if (!session) return { userId: null, principals: [], teachers: [], error: 'You are not signed in.' };

                const [profileResult, contactsResult] = await Promise.all([
                    db().from('profiles').select('school, assigned_institution').eq('id', session.user.id).single(),
                    db().rpc('message_contacts')
                ]);
                if (contactsResult.error) {
                    console.error('Could not load colleagues:', contactsResult.error.message);
                    return { userId: session.user.id, principals: [], teachers: [], error: 'the list of people at your school could not be loaded. Please try again later.' };
                }

                const mySchool = normalise(profileResult.data?.school || profileResult.data?.assigned_institution);
                const sameSchool = (contactsResult.data || []).filter((person) => mySchool && normalise(person.school) === mySchool);
                return {
                    userId: session.user.id,
                    principals: sameSchool.filter((person) => person.role === 'principal'),
                    teachers: sameSchool.filter((person) => person.role === 'teacher' && person.id !== session.user.id),
                    error: mySchool ? null : 'Your profile has no school set.'
                };
            })();
        }
        return schoolPeoplePromise;
    }

    // Checks there is a principal to send the request to. Returns the
    // principal, or null after telling the teacher why not.
    async function findPrincipal() {
        const people = await loadSchoolPeople();
        const principal = people.principals[0];
        if (!principal) {
            await window.showMessage(people.error
                ? `Could not find your principal: ${people.error}`
                : 'No principal is registered for your school yet, so the request could not be sent. Please ask the administrator to check your school.');
            return null;
        }
        return principal;
    }

    async function fileRequest(row) {
        const { error } = await db().from('teacher_requests').insert(row);
        if (error) {
            console.error('Could not file the request:', error.message);
            await window.showMessage(`The request could not be sent. ${problemText(error)}`);
            return false;
        }
        return true;
    }

    // ---------- Leave requests ----------

    async function fillSubstituteChoices() {
        const select = document.getElementById('substituteSelect');
        if (!select) return;
        const people = await loadSchoolPeople();

        select.innerHTML = '<option value="" selected>-- Optional: Select Cover Teacher --</option>';
        if (people.teachers.length === 0) {
            const none = document.createElement('option');
            none.disabled = true;
            none.textContent = 'No other teachers found at your school';
            select.appendChild(none);
            return;
        }
        people.teachers.forEach((teacher) => {
            const option = document.createElement('option');
            option.value = teacher.id;
            option.textContent = teacher.department ? `${personName(teacher)} (${teacher.department})` : personName(teacher);
            select.appendChild(option);
        });
    }

    // Called by the leave form in teacherDashboard.js after it has checked the
    // dates and reason. Returns true when the request was filed.
    window.sendLeaveRequest = async function ({ leaveType, startDate, endDate, substituteId, reason }) {
        const principal = await findPrincipal();
        if (!principal) return false;

        const filed = await fileRequest({
            kind: 'leave',
            leave_type: leaveType,
            start_date: startDate,
            end_date: endDate,
            substitute_id: substituteId || null,
            reason,
            workload_snapshot: currentWorkloadText()
        });
        if (!filed) return false;

        await window.showMessage(`Your leave request was sent to ${personName(principal)} for approval. You can follow it in My Requests.`);
        await loadMyRequests();
        return true;
    };

    // ---------- My Requests table ----------

    function requestSummary(request, people) {
        const nameOf = (id) => {
            const person = people.teachers.find((teacher) => teacher.id === id);
            return person ? personName(person) : null;
        };
        if (request.kind === 'leave') {
            const days = dayCount(request.start_date, request.end_date);
            const substitute = request.substitute_id ? (nameOf(request.substitute_id) || 'a colleague') : 'none named';
            return {
                title: request.leave_type || 'Leave',
                details: `${dateRange(request.start_date, request.end_date)} (${days} day${days === 1 ? '' : 's'}) · Substitute: ${substitute}`
            };
        }
        if (request.kind === 'reupload') {
            return {
                title: 'Reopen class program',
                details: `Trimester ${request.term}, SY ${request.school_year}`
            };
        }
        const hours = request.duty_hours ? ` (${request.duty_hours} hrs/week)` : '';
        const assignee = request.proposed_assignee_id ? (nameOf(request.proposed_assignee_id) || 'a colleague') : 'principal to decide';
        const moved = request.duty_moved_to ? ` · Moved to ${nameOf(request.duty_moved_to) || 'a colleague'}` : '';
        return {
            title: 'Workload reallocation',
            details: `${request.duty_title}${hours} · Proposed: ${assignee}${request.effective_date ? ` · From ${formatDate(request.effective_date)}` : ''}${moved}`
        };
    }

    // Also called by the dashboard after a reopen request (teacherDashboard.js).
    window.reloadMyRequests = () => loadMyRequests();

    async function loadMyRequests() {
        const tableBody = document.getElementById('absenceTableBody');
        if (!tableBody) return;
        const { data: { session } } = await db().auth.getSession();
        if (!session) return;

        const [{ data: requests, error }, people] = await Promise.all([
            db().from('teacher_requests').select('*').eq('teacher_id', session.user.id).order('created_at', { ascending: false }),
            loadSchoolPeople()
        ]);

        const message = (text, colour = '#64748b') => {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:${colour}; padding:2rem;"></td></tr>`;
            tableBody.querySelector('td').textContent = text;
        };
        if (error) {
            console.error('Could not load requests:', error.message);
            message(problemText(error), '#b91c1c');
            return;
        }
        updatePendingCount((requests || []).filter((r) => r.status === 'pending').length);
        if (!requests || requests.length === 0) {
            message('You have not filed any requests yet.');
            return;
        }

        tableBody.innerHTML = '';
        requests.forEach((request) => {
            const { title, details } = requestSummary(request, people);
            const status = STATUS[request.status] || STATUS.pending;
            const row = document.createElement('tr');

            const filed = document.createElement('td');
            filed.textContent = formatDate(request.created_at);

            const type = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = title;
            type.appendChild(strong);

            const detail = document.createElement('td');
            detail.className = 'request-details';
            detail.textContent = details;
            const reason = document.createElement('div');
            reason.className = 'request-reason';
            reason.textContent = `Reason: ${request.reason}`;
            detail.appendChild(reason);

            const statusCell = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `status-badge ${status.css}`;
            badge.innerHTML = `<i class="fas ${status.icon}"></i>`;
            badge.appendChild(document.createTextNode(status.label));
            statusCell.appendChild(badge);
            if (request.decided_at && request.status !== 'pending') {
                const when = document.createElement('div');
                when.className = 'request-reason';
                when.textContent = formatDate(request.decided_at);
                statusCell.appendChild(when);
            }

            const note = document.createElement('td');
            note.textContent = request.decision_note || '—';
            if (!request.decision_note) note.style.color = '#94a3b8';

            const action = document.createElement('td');
            if (request.status === 'pending') {
                const cancel = document.createElement('button');
                cancel.type = 'button';
                cancel.className = 'btn-link btn-link--danger';
                cancel.textContent = 'Cancel';
                cancel.addEventListener('click', () => cancelRequest(request, cancel));
                action.appendChild(cancel);
            }

            row.append(filed, type, detail, statusCell, note, action);
            tableBody.appendChild(row);
        });
    }

    function updatePendingCount(count) {
        const badge = document.getElementById('myRequestsPending');
        if (!badge) return;
        badge.textContent = count ? `${count} waiting` : '';
        badge.hidden = !count;
    }

    async function cancelRequest(request, button) {
        const what = { leave: 'leave request', reupload: 'request to reopen your class program' }[request.kind] || 'reallocation request';
        if (!await window.askConfirm(`Cancel this ${what}? Your principal will no longer see it as pending.`, { confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true })) return;
        button.disabled = true;
        const { error } = await db().rpc('cancel_teacher_request', { p_request_id: request.id });
        if (error) {
            button.disabled = false;
            await window.showMessage(`The request could not be cancelled. ${problemText(error)}`);
            return;
        }
        await loadMyRequests();
    }

    // ---------- Workload reallocation requests ----------

    async function fillDutyChoices() {
        const select = document.getElementById('targetDutySelect');
        if (!select) return;
        const { data: { session } } = await db().auth.getSession();
        if (!session) return;

        const schoolYear = typeof getActiveSchoolYear === 'function' ? getActiveSchoolYear() : window.currentSchoolYear();
        const { data: duties, error } = await db()
            .from('ancillary_duties')
            .select('*')
            .eq('teacher_id', session.user.id)
            .eq('school_year', schoolYear);
        if (error) console.error('Could not load your duties:', error.message);

        myDuties = (duties || []).filter((duty) => window.dutyTitle(duty));
        select.innerHTML = '';
        myDuties.forEach((duty) => {
            const option = document.createElement('option');
            option.value = duty.id;
            option.textContent = duty.hours_per_week ? `${window.dutyTitle(duty)} (${duty.hours_per_week} hrs/week)` : window.dutyTitle(duty);
            select.appendChild(option);
        });
        const other = document.createElement('option');
        other.value = OTHER_DUTY;
        other.textContent = myDuties.length ? 'Other duty (explain in the remarks)' : 'No duties recorded: explain in the remarks';
        select.appendChild(other);

        const hint = document.getElementById('targetDutyHint');
        if (hint) {
            hint.textContent = myDuties.length
                ? `Your ancillary duties for school year ${schoolYear}.`
                : `No ancillary duties are recorded for school year ${schoolYear}. Upload your class program first, or describe the duty in the remarks.`;
        }
    }

    async function fillAssigneeChoices() {
        const dropdown = document.getElementById('assigneeDropdown');
        if (!dropdown) return;
        const people = await loadSchoolPeople();
        dropdown.innerHTML = '';
        if (people.teachers.length === 0) {
            dropdown.innerHTML = '<div class="dropdown-item is-empty">No other teachers found at your school</div>';
            return;
        }
        people.teachers.forEach((teacher) => {
            const item = document.createElement('div');
            item.className = 'dropdown-item';
            item.dataset.id = teacher.id;
            item.textContent = teacher.department ? `${personName(teacher)} (${teacher.department})` : personName(teacher);
            dropdown.appendChild(item);
        });
    }

    function setupAssigneeSearch() {
        const input = document.getElementById('proposedAssigneeInput');
        const dropdown = document.getElementById('assigneeDropdown');
        const wrapper = input?.closest('.searchable-select-wrapper');
        if (!input || !dropdown || !wrapper) return;

        const filter = () => {
            const query = normalise(input.value);
            dropdown.querySelectorAll('.dropdown-item[data-id]').forEach((item) => {
                item.hidden = Boolean(query) && !normalise(item.textContent).includes(query);
            });
        };
        input.addEventListener('focus', () => { filter(); dropdown.classList.add('open'); });
        input.addEventListener('input', () => {
            delete input.dataset.id; // typed text no longer matches a chosen teacher
            filter();
            dropdown.classList.add('open');
        });
        document.addEventListener('click', (event) => {
            if (!wrapper.contains(event.target)) dropdown.classList.remove('open');
        });
        dropdown.addEventListener('click', (event) => {
            const item = event.target.closest('.dropdown-item[data-id]');
            if (!item) return;
            input.value = item.textContent.trim();
            input.dataset.id = item.dataset.id;
            dropdown.classList.remove('open');
        });
    }

    async function submitReallocation(button) {
        const dutyChoice = document.getElementById('targetDutySelect')?.value;
        const effectiveDate = document.getElementById('effectiveDateInput')?.value;
        const remarks = document.getElementById('justificationTextarea')?.value.trim();
        const assigneeInput = document.getElementById('proposedAssigneeInput');

        if (!dutyChoice) { await window.showMessage('Please choose the duty you want moved.'); return; }
        if (!effectiveDate) { await window.showMessage('Please choose an effective date.'); return; }
        if (!remarks) { await window.showMessage('Please explain why the duty should be moved.'); return; }
        if (assigneeInput?.value.trim() && !assigneeInput.dataset.id) {
            await window.showMessage('Please pick the proposed teacher from the list, or clear the field to let the principal decide.');
            return;
        }

        const duty = myDuties.find((item) => item.id === dutyChoice);
        const schoolYear = typeof getActiveSchoolYear === 'function' ? getActiveSchoolYear() : window.currentSchoolYear();

        button.disabled = true;
        try {
            const principal = await findPrincipal();
            if (!principal) return;
            const filed = await fileRequest({
                kind: 'reallocation',
                school_year: schoolYear,
                duty_id: duty?.id || null,
                duty_title: duty ? window.dutyTitle(duty) : 'Other duty (see reason)',
                duty_hours: duty ? Number(duty.hours_per_week) || null : null,
                proposed_assignee_id: assigneeInput?.dataset.id || null,
                effective_date: effectiveDate,
                reason: remarks,
                workload_snapshot: currentWorkloadText()
            });
            if (!filed) return;

            await window.showMessage(`Your reallocation request was sent to ${personName(principal)} for approval. You can follow it in My Requests.`);
            document.getElementById('justificationTextarea').value = '';
            if (assigneeInput) { assigneeInput.value = ''; delete assigneeInput.dataset.id; }
            document.getElementById('requestAdjustmentModal')?.classList.remove('active');
            document.body.style.overflow = '';
            await loadMyRequests();
        } finally {
            button.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!window.supabaseClient) return;
        fillSubstituteChoices();
        fillAssigneeChoices();
        setupAssigneeSearch();
        loadMyRequests();

        const effective = document.getElementById('effectiveDateInput');
        if (effective) {
            const today = new Date();
            effective.min = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        }

        document.getElementById('requestAdjustmentBtn')?.addEventListener('click', fillDutyChoices);
        document.getElementById('openReallocationBtn')?.addEventListener('click', () => {
            document.getElementById('requestAdjustmentBtn')?.click();
        });
        const submitButton = document.getElementById('submitAdjustmentBtn');
        submitButton?.addEventListener('click', () => submitReallocation(submitButton));
    });
})();
