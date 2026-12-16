// Requests for Approval on the principal dashboard: leave and workload
// reallocation requests from teachers at the principal's school
// (supabase/teacher_requests.sql). Approving a reallocation can move the duty
// to another teacher; the workload preview uses the same WLU weights as the
// rest of the dashboard.
//
// principalDashboard.js calls window.renderPrincipalRequests(teachers) with the
// school's teachers after it has worked out their workload.

(function () {
    const KIND_LABEL = { leave: 'Leave', reallocation: 'Workload reallocation', reupload: 'Reopen class program' };
    const STATUS_LABEL = { pending: 'Pending', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled by teacher' };
    const NO_MOVE = '';
    // Named one by one so nothing about a teacher's burnout is ever loaded here.
    const REQUEST_COLUMNS = 'id, teacher_id, kind, status, leave_type, start_date, end_date, substitute_id, school_year, term, duty_id, duty_title, duty_hours, proposed_assignee_id, effective_date, reason, workload_snapshot, decision_note, decided_at, duty_moved_to, created_at';

    let teachersById = new Map();
    let requests = [];
    let view = 'pending';

    const db = () => window.supabaseClient;
    const byId = (id) => document.getElementById(id);
    const formatDate = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const dayCount = (start, end) => Math.round((new Date(`${end}T00:00:00`) - new Date(`${start}T00:00:00`)) / 86400000) + 1;
    const nameOf = (id) => {
        const teacher = teachersById.get(id);
        if (!teacher) return 'Unknown teacher';
        const name = `${teacher.first_name || ''} ${teacher.last_name || ''}`.trim() || 'Unnamed teacher';
        return teacher.teacher_code ? `${name} (${teacher.teacher_code})` : name;
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function problemText(error) {
        const message = error?.message || '';
        if (/teacher_requests|relation .* does not exist|schema cache|function .* does not exist/i.test(message)) {
            return 'Requests are not set up yet. Run supabase/teacher_requests.sql in the Supabase SQL editor.';
        }
        return message || 'Something went wrong. Please try again.';
    }

    // WLU a duty adds, using the weights in calculateWLUDetails.
    function dutyWlu(request) {
        const hours = Number(request.duty_hours) || 0;
        const special = window.isSpecialAssignment({ duty_title: request.duty_title });
        return hours * (special ? 2.0 : 1.5);
    }

    function badge(wlu) {
        const level = window.workloadLevel(wlu);
        return el('span', `wl-badge wl-badge--${level.badge}`, level.label);
    }

    // Without teaching hours on record, how busy a teacher really is isn't known.
    const loadIsKnown = (teacher) => (teacher?.teachingHours || 0) > 0;

    function currentBadge(teacher) {
        return teacher.status === 'NO RECORD'
            ? el('span', 'wl-badge wl-badge--neutral', 'No record yet')
            : badge(teacher.totalJDS || 0);
    }

    function impactLine(label, before, after) {
        const line = el('div', 'request-impact-line');
        line.appendChild(el('span', 'request-impact-name', label));
        const values = el('span', 'request-impact-values', `${before.toFixed(1)} → ${after.toFixed(1)} WLU `);
        line.appendChild(values);
        line.appendChild(badge(after));
        return line;
    }

    function renderImpact(container, request, moveTo) {
        container.replaceChildren();
        const requester = teachersById.get(request.teacher_id);
        const wlu = dutyWlu(request);
        if (!moveTo) {
            container.appendChild(el('p', 'request-impact-note', 'Approving without moving the duty records your decision only; no workload changes.'));
            return;
        }
        if (!wlu) {
            container.appendChild(el('p', 'request-impact-note', 'This duty has no hours recorded, so the workload change cannot be previewed.'));
            return;
        }
        const receiver = teachersById.get(moveTo);
        container.appendChild(el('p', 'request-impact-title', `If approved (${wlu.toFixed(1)} WLU moves):`));
        if (requester) container.appendChild(impactLine(nameOf(request.teacher_id), requester.totalJDS || 0, Math.max(0, (requester.totalJDS || 0) - wlu)));
        if (receiver) {
            const after = (receiver.totalJDS || 0) + wlu;
            container.appendChild(impactLine(nameOf(moveTo), receiver.totalJDS || 0, after));
            if (after > 75) container.appendChild(el('p', 'request-impact-warn', `${nameOf(moveTo)} would be overloaded (above 75 WLU). Consider someone else.`));
            else if (!loadIsKnown(receiver)) container.appendChild(el('p', 'request-impact-warn', `${nameOf(moveTo)} has no class program on record, so their real workload may be higher than shown.`));
        }
    }

    function detailRows(request) {
        const rows = [];
        if (request.kind === 'leave') {
            const days = dayCount(request.start_date, request.end_date);
            rows.push(['Leave', request.leave_type]);
            rows.push(['Dates', `${formatDate(request.start_date)}${request.start_date === request.end_date ? '' : ` to ${formatDate(request.end_date)}`} (${days} day${days === 1 ? '' : 's'})`]);
            rows.push(['Substitute', request.substitute_id ? nameOf(request.substitute_id) : 'None named; assign one if needed']);
        } else if (request.kind === 'reupload') {
            rows.push(['Class program', `Trimester ${request.term}, SY ${request.school_year}`]);
            rows.push(['If approved', 'The teacher can upload a corrected class program for the next 7 days. The current one stays in their history.']);
        } else {
            rows.push(['Duty', `${request.duty_title}${request.duty_hours ? ` · ${request.duty_hours} hrs/week · ${dutyWlu(request).toFixed(1)} WLU` : ''}`]);
            rows.push(['Proposed teacher', request.proposed_assignee_id ? nameOf(request.proposed_assignee_id) : 'None; the teacher left it to you']);
            if (request.effective_date) rows.push(['Effective', formatDate(request.effective_date)]);
        }
        if (request.workload_snapshot) rows.push(['Workload when filed', request.workload_snapshot]);
        rows.push(['Reason', request.reason]);
        return rows;
    }

    function renderCard(request) {
        const card = el('article', `request-card request-card--${request.status}`);
        card.dataset.id = request.id;

        const head = el('div', 'request-card-head');
        const who = el('div');
        who.appendChild(el('strong', 'request-card-name', nameOf(request.teacher_id)));
        who.appendChild(el('span', 'request-card-meta', `Filed ${formatDate(request.created_at)}`));
        head.appendChild(who);
        const tags = el('div', 'request-card-tags');
        tags.appendChild(el('span', `request-kind request-kind--${request.kind}`, KIND_LABEL[request.kind] || request.kind));
        tags.appendChild(el('span', `request-status request-status--${request.status}`, STATUS_LABEL[request.status] || request.status));
        head.appendChild(tags);
        card.appendChild(head);

        const list = el('dl', 'request-details-list');
        detailRows(request).forEach(([label, value]) => {
            list.appendChild(el('dt', null, label));
            list.appendChild(el('dd', null, value));
        });
        card.appendChild(list);

        const teacher = teachersById.get(request.teacher_id);
        if (teacher) {
            const current = el('p', 'request-current');
            current.appendChild(document.createTextNode(`Current workload this school year: ${(teacher.totalJDS || 0).toFixed(1)} WLU `));
            current.appendChild(currentBadge(teacher));
            const link = el('a', 'request-report-link', 'Open workload report');
            link.href = `workload_report.html?id=${encodeURIComponent(request.teacher_id)}`;
            current.appendChild(document.createTextNode(' · '));
            current.appendChild(link);
            card.appendChild(current);
        }

        if (request.status !== 'pending') {
            const outcome = el('p', 'request-outcome');
            const parts = [];
            if (request.decided_at) parts.push(`${STATUS_LABEL[request.status]} on ${formatDate(request.decided_at)}`);
            if (request.duty_moved_to) parts.push(`duty moved to ${nameOf(request.duty_moved_to)}`);
            outcome.textContent = parts.join(' · ') || STATUS_LABEL[request.status];
            card.appendChild(outcome);
            if (request.decision_note) card.appendChild(el('p', 'request-outcome-note', `Your note: ${request.decision_note}`));
            return card;
        }

        const form = el('div', 'request-decision');
        let moveSelect = null;
        if (request.kind === 'reallocation') {
            const label = el('label', 'request-field-label', 'Move the duty to');
            moveSelect = el('select', 'request-move-select');
            moveSelect.id = `move-${request.id}`;
            label.htmlFor = moveSelect.id;
            moveSelect.appendChild(new Option('Do not move it (approve the request only)', NO_MOVE));
            [...teachersById.values()]
                .filter((t) => t.id !== request.teacher_id)
                .sort((a, b) => loadIsKnown(b) - loadIsKnown(a) || (a.totalJDS || 0) - (b.totalJDS || 0))
                .forEach((t) => {
                    const load = loadIsKnown(t)
                        ? `${(t.totalJDS || 0).toFixed(1)} WLU (${window.workloadLevel(t.totalJDS || 0).label})`
                        : 'no class program on record';
                    moveSelect.appendChild(new Option(`${nameOf(t.id)} · ${load}`, t.id));
                });
            const proposed = request.proposed_assignee_id && teachersById.has(request.proposed_assignee_id) ? request.proposed_assignee_id : null;
            const lightest = [...moveSelect.options].find((o) => loadIsKnown(teachersById.get(o.value)));
            moveSelect.value = proposed || (dutyWlu(request) && lightest ? lightest.value : NO_MOVE);
            form.appendChild(label);
            form.appendChild(moveSelect);
            window.makeSearchable?.(moveSelect);
            if (/^other duty/i.test(request.duty_title || '')) {
                moveSelect.value = NO_MOVE;
                moveSelect.disabled = true;
                form.appendChild(el('p', 'request-impact-note', 'The teacher described a duty that is not in their records, so it cannot be moved automatically.'));
            }
            const impact = el('div', 'request-impact');
            form.appendChild(impact);
            renderImpact(impact, request, moveSelect.value);
            moveSelect.addEventListener('change', () => renderImpact(impact, request, moveSelect.value));
        }

        const noteLabel = el('label', 'request-field-label', 'Note to the teacher (required when declining)');
        const note = el('textarea', 'request-note');
        note.rows = 2;
        note.id = `note-${request.id}`;
        noteLabel.htmlFor = note.id;
        note.placeholder = {
            leave: 'e.g. Approved. Ms. Cruz will cover your class.',
            reupload: 'e.g. Approved. Upload the corrected file this week.'
        }[request.kind] || 'e.g. Approved; Mr. Santos takes over from Monday.';
        form.appendChild(noteLabel);
        form.appendChild(note);

        const actions = el('div', 'request-actions');
        const decline = el('button', 'btn-outline request-decline');
        decline.type = 'button';
        decline.innerHTML = '<i class="fas fa-times"></i> Decline';
        const approve = el('button', 'btn-primary request-approve');
        approve.type = 'button';
        approve.innerHTML = '<i class="fas fa-check"></i> Approve';
        actions.append(decline, approve);
        form.appendChild(actions);

        const decide = async (approveIt) => {
            const text = note.value.trim();
            if (!approveIt && !text) {
                await window.showMessage('Please write a short note telling the teacher why the request is declined.');
                note.focus();
                return;
            }
            const moveTo = approveIt && moveSelect && !moveSelect.disabled ? moveSelect.value : NO_MOVE;
            if (approveIt && moveTo && !await window.askConfirm(`Approve and move "${request.duty_title}" from ${nameOf(request.teacher_id)} to ${nameOf(moveTo)}? Both teachers will be notified.`)) return;
            approve.disabled = true;
            decline.disabled = true;
            const { error } = await db().rpc('decide_teacher_request', {
                p_request_id: request.id,
                p_approve: approveIt,
                p_note: text || null,
                p_move_to: moveTo || null
            });
            if (error) {
                approve.disabled = false;
                decline.disabled = false;
                await window.showMessage(`The decision could not be saved. ${problemText(error)}`);
                return;
            }
            window.logActivity?.(approveIt ? 'request.approve' : 'request.decline', `${KIND_LABEL[request.kind]}: ${nameOf(request.teacher_id)}`);
            // Moving a duty changes workloads, so reload the whole dashboard.
            if (moveTo && typeof window.loadPrincipalDashboardData === 'function') await window.loadPrincipalDashboardData();
            else await loadRequests();
        };
        approve.addEventListener('click', () => decide(true));
        decline.addEventListener('click', () => decide(false));

        card.appendChild(form);
        return card;
    }

    function render() {
        const list = byId('requestsList');
        if (!list) return;
        const pending = requests.filter((r) => r.status === 'pending');
        const shown = view === 'pending' ? pending : view === 'decided' ? requests.filter((r) => r.status !== 'pending') : requests;

        const count = byId('requestsPendingCount');
        if (count) count.textContent = String(pending.length);
        const navCount = byId('navRequestsCount');
        if (navCount) {
            navCount.textContent = pending.length ? String(pending.length) : '';
            navCount.hidden = !pending.length;
        }
        document.querySelectorAll('[data-requests-view]').forEach((tab) => {
            tab.classList.toggle('active', tab.dataset.requestsView === view);
            tab.setAttribute('aria-selected', String(tab.dataset.requestsView === view));
        });

        list.replaceChildren();
        if (!shown.length) {
            list.appendChild(el('p', 'requests-empty', view === 'pending'
                ? 'No requests are waiting for your decision.'
                : view === 'decided' ? 'No decided requests yet.' : 'No requests from your teachers yet.'));
            return;
        }
        shown.forEach((request) => list.appendChild(renderCard(request)));
    }

    async function loadRequests() {
        const list = byId('requestsList');
        if (!list) return;
        const { data, error } = await db()
            .from('teacher_requests')
            .select(REQUEST_COLUMNS)
            .order('created_at', { ascending: false })
            .limit(200);
        if (error) {
            console.error('Could not load requests:', error.message);
            list.replaceChildren(el('p', 'requests-empty requests-error', problemText(error)));
            return;
        }
        // Pending first (oldest first, so nothing waits too long), then the rest newest first.
        const pending = (data || []).filter((r) => r.status === 'pending').reverse();
        requests = [...pending, ...(data || []).filter((r) => r.status !== 'pending')];
        render();
    }

    window.renderPrincipalRequests = async function (teachers) {
        teachersById = new Map((teachers || []).map((t) => [t.id, t]));
        await loadRequests();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('[data-requests-view]').forEach((tab) => {
            tab.addEventListener('click', () => {
                view = tab.dataset.requestsView;
                render();
            });
        });
    });
})();
