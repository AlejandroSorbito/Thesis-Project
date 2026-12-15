(function() {
    let eventsList = [];
    let currentDate = new Date();
    let selectedDate = new Date();
    let userRole = 'teacher';
    let userId = null;
    let mySchool = '';
    let schoolTeachers = []; // the principal's own teachers, for the audience list

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', async () => {
            await initCalendar();
            setupEventListeners();
        });
    } else {
        initCalendar().then(() => setupEventListeners());
    }

    async function initCalendar() {
        // Resolve role immediately from sessionStorage or query param fallback
        let sessionRole = sessionStorage.getItem('kandili_user_role') || new URLSearchParams(window.location.search).get('role') || 'Teacher';
        userRole = sessionRole.toLowerCase();
        updateUserRoleBadge(userRole);
        updateCategoryDropdown();
        updateAudienceDropdown();

        // Render calendar grid & live header clock immediately with current date
        updateHeaderClock();
        renderCalendar();

        // Check auth and fetch events in the background
        try {
            if (window.supabaseClient && window.supabaseClient.auth) {
                const { data } = await window.supabaseClient.auth.getSession();
                const session = data ? data.session : null;
                if (session) {
                    userId = session.user.id;
                    const { data: profile } = await window.supabaseClient
                        .from('profiles')
                        .select('role, school, assigned_institution')
                        .eq('id', userId)
                        .maybeSingle();

                    if (profile && profile.role) {
                        userRole = profile.role.toLowerCase();
                        mySchool = profile.school || profile.assigned_institution || '';
                        sessionStorage.setItem('kandili_user_role', profile.role);
                        if (userRole === 'principal') schoolTeachers = await loadSchoolTeachers(profile.school);
                        updateUserRoleBadge(userRole);
                        updateCategoryDropdown();
                        updateAudienceDropdown();
                    }
                }
            }
        } catch (err) {
            console.warn("Calendar auth notice:", err);
        }

        await fetchCalendarEvents();
        renderCalendar();
    }

    function updateUserRoleBadge(role) {
        const badge = document.getElementById('userRoleBadge');
        if (!badge) return;
        const rawRole = (role || 'Teacher').trim();
        const displayRole = rawRole.charAt(0).toUpperCase() + rawRole.slice(1).toLowerCase();
        badge.innerHTML = `<i class="fas fa-user-shield"></i> Active Role: ${displayRole}`;
    }

    function updateHeaderClock() {
        const navDate = document.getElementById('navDateDisplay') || document.querySelector('.theme-nav__date');
        if (!navDate) return;

        function tick() {
            const now = new Date();
            const dateStr = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
            const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            navDate.innerHTML = `<i class="far fa-calendar-alt"></i> ${dateStr} | ${timeStr}`;
        }
        tick();
        setInterval(tick, 1000);
    }

    function updateCategoryDropdown() {
        const eventTypeSelect = document.getElementById('eventType');
        if (!eventTypeSelect) return;

        if (userRole === 'principal' || userRole === 'admin') {
            eventTypeSelect.innerHTML = `
                <option value="schoolwide">${userRole === 'admin' ? 'All Schools Event (Visible to every school)' : 'Schoolwide Event (Visible to your school only)'}</option>
                <option value="personal">Personal Note (Visible only to you)</option>
            `;
        } else {
            eventTypeSelect.innerHTML = `
                <option value="personal">Personal Event (Visible only to you)</option>
            `;
        }
    }

    // Teachers may only target their own class or themselves; principals and admins keep every option.
    const TEACHER_AUDIENCES = [
        { value: 'My Class / Assigned Section', label: 'My Class / Assigned Section' },
        { value: 'Personal / Self Only', label: 'Personal / Self Only' }
    ];
    const PRINCIPAL_AUDIENCES = [
        { value: 'All Faculty', label: 'All Faculty / School-Wide' },
        { value: 'Grades 1-3 Primary', label: 'Grades 1-3 Primary' },
        { value: 'Grades 4-6 Intermediate', label: 'Grades 4-6 Intermediate' },
        { value: 'Ancillary Coordinators', label: 'Ancillary Coordinators' },
        { value: 'My Classroom', label: 'My Classroom (Personal Reminder)' }
    ];

    // Teachers at the principal's school, labelled "Name (code)".
    async function loadSchoolTeachers(school) {
        if (!school) return [];
        const { data, error } = await window.supabaseClient
            .from('profiles')
            .select('first_name, last_name, teacher_code')
            .eq('role', 'teacher')
            .eq('school', school)
            .order('last_name', { ascending: true });
        if (error) {
            console.warn('Could not load teachers for the audience list:', error.message);
            return [];
        }
        return (data || []).map((teacher) => {
            const name = [teacher.first_name, teacher.last_name].filter(Boolean).join(' ') || 'Unnamed teacher';
            const label = teacher.teacher_code ? `${name} (${teacher.teacher_code})` : name;
            return { value: label, label };
        });
    }

    function updateAudienceDropdown() {
        const audienceSelect = document.getElementById('targetAudience');
        if (!audienceSelect) return;

        const canTargetSchool = userRole === 'principal' || userRole === 'admin';
        const options = canTargetSchool ? PRINCIPAL_AUDIENCES : TEACHER_AUDIENCES;
        audienceSelect.innerHTML = '';
        options.forEach(({ value, label }) => audienceSelect.add(new Option(label, value)));

        const teachers = userRole === 'principal' ? schoolTeachers : [];
        if (teachers.length) {
            const group = document.createElement('optgroup');
            group.label = 'A specific teacher';
            teachers.forEach(({ value, label }) => group.appendChild(new Option(label, value)));
            audienceSelect.appendChild(group);
        }
        audienceSelect.value = options[0].value;

        const hint = document.getElementById('targetAudienceHint');
        if (hint) {
            hint.textContent = !canTargetSchool
                ? 'Teachers can schedule events for their own class or for themselves only.'
                : teachers.length
                    ? 'Schedule for the whole school, a grade level, or a specific teacher.'
                    : 'Schedule for the whole school or a grade level.';
        }
    }

    function formatTime12h(time24) {
        if (!time24) return '';
        const parts = time24.split(':');
        const h = parseInt(parts[0], 10);
        const m = parseInt(parts[1] || '0', 10);
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
    }

    function calculateDurationHrs(start24, end24) {
        if (!start24 || !end24) return '';
        const [h1, m1] = start24.split(':').map(Number);
        const [h2, m2] = end24.split(':').map(Number);
        let diffMins = (h2 * 60 + m2) - (h1 * 60 + m1);
        if (diffMins <= 0) diffMins += 24 * 60;
        const hrs = (diffMins / 60).toFixed(1).replace(/\.0$/, '');
        return `${hrs} hr${hrs === '1' ? '' : 's'}`;
    }

    // Older versions also kept each event in this browser, which showed saved
    // events twice. This account's leftovers are saved to Supabase once (unless
    // already there), then dropped from the browser.
    async function moveBrowserEvents(savedEvents) {
        const KEY = 'kandili_custom_events';
        let stored;
        try {
            stored = JSON.parse(localStorage.getItem(KEY) || '[]');
        } catch (err) {
            stored = [];
        }
        if (!userId || !Array.isArray(stored) || !stored.length) return false;
        const mine = stored.filter((e) => e.createdBy === userId && e.title && e.date);
        const missing = mine.filter((e) => !savedEvents.some((s) => s.title === e.title && s.date === e.date));
        if (missing.length) {
            const { error } = await window.supabaseClient.from('events').insert(missing.map((e) => ({
                title: e.title,
                event_type: e.type === 'schoolwide' && userRole !== 'teacher' ? 'schoolwide' : 'personal',
                description: JSON.stringify({ time: e.time, target: e.target, daysSpan: e.daysSpan || 1 }),
                start_time: `${e.date}T00:00:00Z`,
                created_by: userId
            })));
            if (error) {
                console.warn('Could not save events kept in this browser:', error.message);
                return false;
            }
        }
        const others = stored.filter((e) => e.createdBy !== userId);
        if (others.length) localStorage.setItem(KEY, JSON.stringify(others));
        else localStorage.removeItem(KEY);
        localStorage.removeItem('kandili_deleted_events');
        return missing.length > 0;
    }

    function readEvent(row) {
        let details = { time: row.description || 'All Day' };
        try {
            if (row.description?.trim().startsWith('{')) details = JSON.parse(row.description);
        } catch (err) { /* plain text description */ }
        // Mirrors the rules in supabase/events_by_school.sql. Without that file
        // the events have no school column and any principal can change them.
        const isOwn = row.created_by === userId;
        const sameSchool = row.school === undefined
            || (row.school || '').trim().toLowerCase() === mySchool.trim().toLowerCase() && Boolean(mySchool);
        const canManage = userRole === 'admin' ? row.event_type === 'schoolwide' || isOwn
            : userRole === 'principal' ? isOwn || (row.event_type === 'schoolwide' && sameSchool)
            : row.event_type === 'personal' && isOwn;
        return {
            id: row.id,
            date: row.start_time ? row.start_time.split('T')[0] : formatDateKey(new Date()),
            title: row.title,
            type: row.event_type || 'schoolwide',
            time: details.time || 'All Day',
            startTime: details.startTime || '',
            endTime: details.endTime || '',
            target: details.target || 'All Faculty',
            daysSpan: parseInt(details.daysSpan, 10) || 1,
            createdBy: row.created_by,
            school: row.school, // null: every school
            canManage
        };
    }

    let loadError = '';

    async function fetchCalendarEvents() {
        const read = () => window.supabaseClient.from('events').select('*').order('start_time', { ascending: true });
        let { data, error } = await read();
        if (!error && await moveBrowserEvents(data.map(readEvent))) ({ data, error } = await read());
        if (error) console.error('Could not load calendar events:', error.message);
        loadError = error ? 'Could not load the events. Refresh the page to try again.' : '';
        eventsList = (data || []).map(readEvent);
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    function scopeLabel(event) {
        if (event.type !== 'schoolwide') return 'Personal Note';
        if (event.school === null) return 'All Schools Event';
        return userRole === 'admin' && event.school ? `Schoolwide Event: ${event.school}` : 'Schoolwide Event';
    }

    function isEventOnDate(event, dateObj) {
        if (!event || !event.date) return false;
        const dateKey = formatDateKey(dateObj);
        const span = parseInt(event.daysSpan || 1, 10);
        if (span <= 1) {
            return event.date === dateKey;
        }

        const startDate = new Date(event.date + 'T00:00:00');
        const endDate = new Date(startDate);
        endDate.setDate(startDate.getDate() + (span - 1));

        const targetDate = new Date(dateKey + 'T00:00:00');
        return targetDate >= startDate && targetDate <= endDate;
    }

    // Render Calendar Grid & Sidebar
    function renderCalendar() {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const daysInMonth = lastDay.getDate();
        const firstWeekday = firstDay.getDay();
        const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;

        const monthLabel = document.getElementById('monthLabel');
        const calendarGrid = document.getElementById('calendarMonthGrid') || document.getElementById('calendarGrid');

        if (monthLabel) monthLabel.textContent = currentDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        if (!calendarGrid) return;

        calendarGrid.innerHTML = '';

        const todayKey = formatDateKey(new Date());
        const selectedKey = formatDateKey(selectedDate);
        const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;

        const monthEvents = eventsList.filter(e => isEventOnDate(e, selectedDate) || (e.date && e.date.startsWith(monthKey)));
        
        const countTotal = document.getElementById('statTotalMonth') || document.getElementById('monthEventCount');
        const countSchool = document.getElementById('statSchoolwide') || document.getElementById('schoolCount');
        const countPersonal = document.getElementById('deptCount');

        if (countTotal) countTotal.textContent = monthEvents.length;
        if (countSchool) countSchool.textContent = monthEvents.filter(e => e.type === 'schoolwide').length;
        if (countPersonal) countPersonal.textContent = monthEvents.filter(e => e.type === 'personal').length;

        for (let i = 0; i < totalCells; i++) {
            const dayNumber = i - firstWeekday + 1;
            const cellDate = new Date(year, month, dayNumber);
            const isCurrentMonth = cellDate.getMonth() === month;
            const cellKey = formatDateKey(cellDate);
            const isToday = cellKey === todayKey;
            const isSelected = cellKey === selectedKey;

            const dayEl = document.createElement('div');
            dayEl.className = `calendar-day${isCurrentMonth ? '' : ' disabled other-month'}${isToday ? ' today' : ''}${isSelected ? ' selected' : ''}`;
            dayEl.innerHTML = `
                <div class="date-row">
                    <span class="day-number date-number">${cellDate.getDate()}</span>
                    ${isToday ? '<span class="today-pill" style="background:#0038A8; color:#fff; padding:1px 6px; border-radius:10px; font-size:0.7rem;">Today</span>' : ''}
                </div>
            `;

            if (isCurrentMonth) {
                const dayEvents = eventsList.filter(e => isEventOnDate(e, cellDate));
                dayEvents.slice(0, 2).forEach(event => {
                    const pill = document.createElement('div');
                    pill.className = `event-pill event-${event.type}`;
                    pill.style.cssText = `padding: 2px 6px; margin-top: 4px; border-radius: 4px; font-size: 0.75rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; ${event.type === 'schoolwide' ? 'background: #0038A8; color: #ffffff;' : 'background: #10b981; color: #ffffff;'}`;
                    pill.textContent = (event.daysSpan > 1 ? `[${event.daysSpan}D] ` : '') + event.title;
                    pill.addEventListener('click', (e) => {
                        e.stopPropagation();
                        selectedDate = cellDate;
                        renderCalendar();
                    });
                    dayEl.appendChild(pill);
                });

                if (dayEvents.length > 2) {
                    const more = document.createElement('div');
                    more.className = 'event-pill event-more';
                    more.style.cssText = 'font-size: 0.7rem; color: #64748b; margin-top: 2px;';
                    more.textContent = `+${dayEvents.length - 2} more`;
                    dayEl.appendChild(more);
                }
            }

            dayEl.addEventListener('click', () => {
                if (!isCurrentMonth) return;
                selectedDate = cellDate;
                renderCalendar();
            });

            calendarGrid.appendChild(dayEl);
        }

        updateSelectedEvents();
    }

    function updateSelectedEvents() {
        const selectedDateLabel = document.getElementById('inspectorDateText') || document.getElementById('selectedDateLabel');
        const selectedEvents = document.getElementById('inspectorEventsList') || document.getElementById('selectedEvents');
        const dayEvents = eventsList.filter(e => isEventOnDate(e, selectedDate));

        if (selectedDateLabel) selectedDateLabel.textContent = formatDisplayDate(selectedDate);
        if (!selectedEvents) return;

        if (dayEvents.length === 0) {
            selectedEvents.innerHTML = `<div class="empty-state" style="padding: 1rem 0; color: ${loadError ? '#b91c1c' : '#94a3b8'}; font-size: 0.9rem;">${loadError || 'No events scheduled for this day.'}</div>`;
            return;
        }

        selectedEvents.innerHTML = dayEvents.map(event => `
            <div class="detail-card" style="padding: 0.85rem; margin-bottom: 0.75rem; background: #ffffff; border-left: 4px solid ${event.type === 'schoolwide' ? '#0038A8' : '#10b981'}; border-radius: 6px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                    <div>
                        <strong style="color: #0f172a; font-size: 0.95rem;">${escapeHtml(event.title)}</strong>
                        <div style="font-size: 0.8rem; color: #475569; margin-top: 4px; display: flex; flex-direction: column; gap: 2px;">
                            <span><i class="far fa-clock" style="width: 14px; color: #0038A8;"></i> ${escapeHtml(event.time)}</span>
                            <span><i class="fas fa-users" style="width: 14px; color: #059669;"></i> Target: <strong>${escapeHtml(event.target)}</strong></span>
                            <span style="font-size: 0.75rem; text-transform: capitalize; font-weight: 600; color: ${event.type === 'schoolwide' ? '#0038A8' : '#059669'}; margin-top: 2px;">
                                &bull; ${escapeHtml(scopeLabel(event))} ${event.daysSpan > 1 ? `(${event.daysSpan}-Day Span)` : ''}
                            </span>
                        </div>
                    </div>
                    ${event.canManage ? `<span style="white-space: nowrap;">
                        <button type="button" class="edit-evt-btn" data-id="${escapeHtml(event.id)}" style="background: none; border: none; color: #0038A8; cursor: pointer; font-size: 0.9rem;" title="Edit event" aria-label="Edit ${escapeHtml(event.title)}"><i class="fas fa-pen"></i></button>
                        <button type="button" class="delete-evt-btn" data-id="${escapeHtml(event.id)}" style="background: none; border: none; color: #ef4444; cursor: pointer; font-size: 0.9rem;" title="Delete event" aria-label="Delete ${escapeHtml(event.title)}"><i class="fas fa-trash-alt"></i></button>
                    </span>` : ''}
                </div>
            </div>
        `).join('');

        // Attach event listener for delete buttons
        document.querySelectorAll('.delete-evt-btn').forEach(btn => {
            btn.addEventListener('click', () => deleteCalendarEvent(btn.dataset.id));
        });
        document.querySelectorAll('.edit-evt-btn').forEach(btn => {
            btn.addEventListener('click', () => openEventForm(eventsList.find(e => String(e.id) === btn.dataset.id)));
        });
    }

    // Fills the form for a new event, or with an event's details to edit it.
    function openEventForm(event = null) {
        const eventForm = document.getElementById('eventForm');
        const byId = (id) => document.getElementById(id);
        updateCategoryDropdown();
        updateAudienceDropdown();
        byId('eventId').value = event?.id || '';
        byId('formHeader').textContent = event ? 'Edit Event' : 'Create New Event';
        byId('saveEventBtn').textContent = event ? 'Save Changes' : 'Save Event';
        byId('eventTitle').value = event?.title || '';
        byId('eventTargetDate').value = event?.date || formatDateKey(selectedDate);
        byId('eventStartTime').value = event?.startTime || '08:00';
        byId('eventEndTime').value = event?.endTime || '12:00';
        byId('eventDaysSpan').value = event?.daysSpan || 1;
        if (event) {
            byId('eventType').value = event.type;
            if (userRole === 'admin' && event.type === 'schoolwide' && event.school) {
                byId('eventType').selectedOptions[0].textContent = `Schoolwide Event (Visible to ${event.school})`;
            }
            const audience = byId('targetAudience');
            if (![...audience.options].some((option) => option.value === event.target)) {
                audience.add(new Option(event.target, event.target));
            }
            audience.value = event.target;
        }
        byId('deleteEventBtn').classList.toggle('hidden', !event);
        eventForm.classList.remove('hidden');
        eventForm.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        byId('eventTitle').focus();
    }

    function setupEventListeners() {
        const prevBtn = document.getElementById('prevMonthBtn');
        const nextBtn = document.getElementById('nextMonthBtn');
        const todayBtn = document.getElementById('todayBtn');
        const addEventBtn = document.getElementById('addEventBtn');
        const cancelEventBtn = document.getElementById('cancelEventBtn');
        const eventForm = document.getElementById('eventForm');
        const refreshBtn = document.getElementById('navRefreshBtn');

        if (prevBtn) prevBtn.addEventListener('click', () => { currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1); renderCalendar(); });
        if (nextBtn) nextBtn.addEventListener('click', () => { currentDate = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1); renderCalendar(); });
        if (todayBtn) todayBtn.addEventListener('click', () => { currentDate = new Date(); selectedDate = new Date(); renderCalendar(); });
        if (refreshBtn) refreshBtn.addEventListener('click', async () => { await fetchCalendarEvents(); renderCalendar(); });

        if (addEventBtn && eventForm) {
            addEventBtn.addEventListener('click', () => openEventForm());
        }
        document.getElementById('deleteEventBtn')?.addEventListener('click', async () => {
            if (await deleteCalendarEvent(document.getElementById('eventId').value)) eventForm.classList.add('hidden');
        });

        if (cancelEventBtn && eventForm) {
            cancelEventBtn.addEventListener('click', () => eventForm.classList.add('hidden'));
        }

        if (eventForm) {
            eventForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const title = document.getElementById('eventTitle').value.trim();
                const type = document.getElementById('eventType').value;
                const targetVal = document.getElementById('targetAudience')?.value || 'All Faculty';
                const daysSpanVal = parseInt(document.getElementById('eventDaysSpan')?.value || '1', 10);
                
                const startTimeVal = document.getElementById('eventStartTime')?.value || '08:00';
                const endTimeVal = document.getElementById('eventEndTime')?.value || '12:00';

                const startStr = formatTime12h(startTimeVal);
                const endStr = formatTime12h(endTimeVal);
                const durationStr = calculateDurationHrs(startTimeVal, endTimeVal);
                
                const timeDisplay = (daysSpanVal > 1) 
                    ? `${daysSpanVal} Days Duration (${startStr} - ${endStr})` 
                    : ((startStr && endStr) ? `${startStr} - ${endStr} (${durationStr})` : 'All Day');

                if (!title) {
                    await window.showMessage('Enter an event title.');
                    return;
                }
                if (!userId) {
                    await window.showMessage('Session expired. Please log in again.');
                    return;
                }

                const eventId = document.getElementById('eventId').value;
                const targetDateVal = document.getElementById('eventTargetDate')?.value || formatDateKey(selectedDate);
                const record = {
                    title,
                    event_type: type === 'personal' ? 'personal' : 'schoolwide',
                    description: JSON.stringify({
                        time: timeDisplay, startTime: startTimeVal, endTime: endTimeVal, target: targetVal, daysSpan: daysSpanVal
                    }),
                    start_time: `${targetDateVal}T00:00:00Z`
                };
                const saveBtn = document.getElementById('saveEventBtn');
                saveBtn.disabled = true;
                const table = window.supabaseClient.from('events');
                const { data, error } = eventId
                    ? await table.update(record).eq('id', eventId).select('id')
                    : await table.insert({ ...record, created_by: userId }).select('id');
                saveBtn.disabled = false;
                if (error || !data?.length) {
                    console.error('Could not save the event:', error?.message || 'no row changed');
                    await window.showMessage(`The event was not saved. ${error?.message || 'It may have been deleted, or it belongs to someone else.'}`);
                    return;
                }
                eventForm.classList.add('hidden');
                selectedDate = new Date(`${targetDateVal}T00:00:00`);
                currentDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
                await fetchCalendarEvents();
                renderCalendar();
            });
        }
    }

    // Returns true when the event was deleted.
    async function deleteCalendarEvent(eventId) {
        const event = eventsList.find(e => String(e.id) === String(eventId));
        if (!event || !await window.askConfirm(`Delete "${event.title}"?`, { confirmLabel: 'Delete', danger: true })) return false;
        const { data, error } = await window.supabaseClient.from('events').delete().eq('id', event.id).select('id');
        if (error || !data?.length) {
            await window.showMessage(`The event was not deleted. ${error?.message || 'It may already be gone, or it belongs to someone else.'}`);
            return false;
        }
        await fetchCalendarEvents();
        renderCalendar();
        return true;
    }

    function formatDateKey(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function formatDisplayDate(date) {
        return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    }
})();