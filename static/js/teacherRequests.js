// Teacher requests on the teacher dashboard: leave requests and workload
// adjustment requests. Both are sent to the principal of the teacher's school
// as messages (messages table), so the principal receives them in Messages
// and the teacher can see whether they have been read.
//
// Colleagues and the principal come from message_contacts()
// (supabase/message_contacts.sql): people at the teacher's own school.

(function () {
    const LEAVE_SUBJECT = 'Leave request';
    const ADJUSTMENT_SUBJECT = 'Workload adjustment request';
    // Same subject format as the Messages page (messageLogic.js).
    const subjectLine = (subject, detail) => `📌 ${subject}${detail ? `: ${detail}` : ''}`;

    let schoolPeoplePromise = null;

    const normalise = (value) => String(value || '').trim().toLowerCase();
    const personName = (person) => `${person.first_name || ''} ${person.last_name || ''}`.trim() || 'Unnamed teacher';
    const formatDate = (isoDate) => new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    // { userId, principals, teachers, error } for the signed-in teacher's school.
    function loadSchoolPeople() {
        if (!schoolPeoplePromise) {
            schoolPeoplePromise = (async () => {
                const { data: { session } } = await window.supabaseClient.auth.getSession();
                if (!session) return { userId: null, principals: [], teachers: [], error: 'You are not signed in.' };

                const [profileResult, contactsResult] = await Promise.all([
                    window.supabaseClient.from('profiles').select('school, assigned_institution').eq('id', session.user.id).single(),
                    window.supabaseClient.rpc('message_contacts')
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
                    teachers: sameSchool.filter((person) => person.role === 'teacher'),
                    error: mySchool ? null : 'Your profile has no school set.'
                };
            })();
        }
        return schoolPeoplePromise;
    }

    // Sends one message to the school's principal. Returns the principal on
    // success, or null after telling the teacher what went wrong.
    async function sendToPrincipal(content) {
        const people = await loadSchoolPeople();
        const principal = people.principals[0];
        if (!principal) {
            alert(people.error
                ? `Could not find your principal: ${people.error}`
                : 'No principal is registered for your school yet, so the request could not be sent. Please ask the administrator to check your school.');
            return null;
        }

        const { error } = await window.supabaseClient
            .from('messages')
            .insert({ sender_id: people.userId, recipient_id: principal.id, content });
        if (error) {
            alert(`The request could not be sent: ${error.message}`);
            return null;
        }
        return principal;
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
    // dates and reason. Returns true when the request was sent.
    window.sendLeaveRequest = async function ({ leaveType, startDate, endDate, substituteId, reason }) {
        const people = await loadSchoolPeople();
        const substitute = people.teachers.find((teacher) => teacher.id === substituteId);
        const days = Math.round((new Date(`${endDate}T00:00:00`) - new Date(`${startDate}T00:00:00`)) / 86400000) + 1;
        const dates = startDate === endDate ? formatDate(startDate) : `${formatDate(startDate)} to ${formatDate(endDate)}`;
        const workload = document.getElementById('modal-current-load')?.textContent.trim();
        const burnout = document.getElementById('modal-exhaustion-index')?.textContent.trim();

        const lines = [
            subjectLine(LEAVE_SUBJECT, `${leaveType}, ${dates}`),
            `Type: ${leaveType}`,
            `Dates: ${dates} (${days} day${days === 1 ? '' : 's'})`,
            `Proposed substitute: ${substitute ? personName(substitute) : 'None, to be assigned by the principal'}`
        ];
        if (workload && workload !== '—') lines.push(`Current workload: ${workload}`);
        if (burnout && burnout !== '—') lines.push(`Latest burnout check: ${burnout}`);
        lines.push(`Reason: ${reason}`);

        const principal = await sendToPrincipal(lines.join('\n'));
        if (!principal) return false;
        alert(`Your leave request was sent to ${personName(principal)}. You can follow it in the Absence Requests table and in Messages.`);
        await loadAbsenceRequests();
        return true;
    };

    // Value of a "Label: value" line in a request message.
    function field(content, label) {
        const line = content.split('\n').find((text) => text.startsWith(`${label}: `));
        return line ? line.slice(label.length + 2) : '';
    }

    // Absence Requests table: the leave requests this teacher has sent.
    async function loadAbsenceRequests() {
        const tableBody = document.getElementById('absenceTableBody');
        if (!tableBody) return;
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        const { data: requests, error } = await window.supabaseClient
            .from('messages')
            .select('content, created_at, is_read')
            .eq('sender_id', session.user.id)
            .like('content', `${subjectLine(LEAVE_SUBJECT)}%`)
            .order('created_at', { ascending: false });

        tableBody.innerHTML = '';
        const message = (text, colour = '#64748b') => {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:${colour}; padding:2rem;"></td></tr>`;
            tableBody.querySelector('td').textContent = text;
        };
        if (error) {
            console.error('Could not load leave requests:', error.message);
            message('Could not load your absence requests.', '#b91c1c');
            return;
        }
        if (!requests || requests.length === 0) {
            message('No absence requests submitted.');
            return;
        }

        requests.forEach((request) => {
            const row = document.createElement('tr');
            const cells = [
                new Date(request.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
                field(request.content, 'Type') || 'Leave',
                field(request.content, 'Latest burnout check') || '—',
                null,
                field(request.content, 'Proposed substitute') || '—',
                `${field(request.content, 'Dates')}. ${field(request.content, 'Reason')}`
            ];
            cells.forEach((value, index) => {
                const cell = document.createElement('td');
                if (index === 3) {
                    const badge = document.createElement('span');
                    badge.className = `status-badge ${request.is_read ? 'status-active' : 'status-pending'}`;
                    badge.textContent = request.is_read ? 'Seen by principal' : 'Sent to principal';
                    cell.appendChild(badge);
                } else {
                    cell.textContent = value;
                }
                if (index === 5) cell.style.color = '#64748b';
                row.appendChild(cell);
            });
            tableBody.appendChild(row);
        });
    }

    // ---------- Workload adjustment requests ----------

    async function fillDutyChoices() {
        const select = document.getElementById('targetDutySelect');
        if (!select) return;
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        const schoolYear = typeof getActiveSchoolYear === 'function' ? getActiveSchoolYear() : window.currentSchoolYear();
        const { data: duties, error } = await window.supabaseClient
            .from('ancillary_duties')
            .select('*')
            .eq('teacher_id', session.user.id)
            .eq('school_year', schoolYear);
        if (error) console.error('Could not load your duties:', error.message);

        select.innerHTML = '';
        (duties || []).forEach((duty) => {
            const title = window.dutyTitle(duty);
            if (!title) return;
            const option = document.createElement('option');
            option.value = title;
            option.textContent = duty.hours_per_week ? `${title} (${duty.hours_per_week} hrs/week)` : title;
            select.appendChild(option);
        });
        const other = document.createElement('option');
        other.value = 'Other duty (see remarks)';
        other.textContent = select.options.length ? 'Other duty (explain in the remarks)' : 'No duties recorded: explain in the remarks';
        select.appendChild(other);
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

    async function submitAdjustment(button) {
        const duty = document.getElementById('targetDutySelect')?.value;
        const effectiveDate = document.getElementById('effectiveDateInput')?.value;
        const remarks = document.getElementById('justificationTextarea')?.value.trim();
        const assigneeInput = document.getElementById('proposedAssigneeInput');

        if (!duty) { alert('Please choose the duty you want adjusted.'); return; }
        if (!effectiveDate) { alert('Please choose an effective date.'); return; }
        if (!remarks) { alert('Please provide justification remarks before submitting.'); return; }
        if (assigneeInput?.value.trim() && !assigneeInput.dataset.id) {
            alert('Please pick the proposed assignee from the list, or clear the field to let the principal decide.');
            return;
        }

        const people = await loadSchoolPeople();
        const assignee = people.teachers.find((teacher) => teacher.id === assigneeInput?.dataset.id);
        const content = [
            subjectLine(ADJUSTMENT_SUBJECT, duty),
            `Duty: ${duty}`,
            `Proposed assignee: ${assignee ? personName(assignee) : 'None, to be decided by the principal'}`,
            `Effective date: ${formatDate(effectiveDate)}`,
            `Reason: ${remarks}`
        ].join('\n');

        button.disabled = true;
        try {
            const principal = await sendToPrincipal(content);
            if (!principal) return;
            alert(`Your adjustment request was sent to ${personName(principal)}. You can find it in Messages under Sent.`);
            document.getElementById('justificationTextarea').value = '';
            if (assigneeInput) { assigneeInput.value = ''; delete assigneeInput.dataset.id; }
            document.getElementById('requestAdjustmentModal')?.classList.remove('active');
            document.body.style.overflow = '';
        } finally {
            button.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!window.supabaseClient) return;
        fillSubstituteChoices();
        fillAssigneeChoices();
        setupAssigneeSearch();
        loadAbsenceRequests();

        document.getElementById('requestAdjustmentBtn')?.addEventListener('click', fillDutyChoices);
        const submitButton = document.getElementById('submitAdjustmentBtn');
        submitButton?.addEventListener('click', () => submitAdjustment(submitButton));
    });
})();
