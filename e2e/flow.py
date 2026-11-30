"""End-to-end flow on an iPhone-sized viewport (demo/local mode).
Run: npm run build && npx vite preview --port 4173, then: pip install playwright && playwright install chromium && python3 e2e/flow.py
Expects the machine date to be in Nov 2026 – Dec 2026 is the spec example month."""
import re, json, sys
from playwright.sync_api import sync_playwright, expect

import os
BASE = os.environ.get('BASE_URL', 'http://127.0.0.1:4173')
SHOTS = os.environ.get('SHOTS_DIR', 'e2e/screenshots')
os.makedirs(SHOTS, exist_ok=True)
errors = []

def shot(page, name):
    page.screenshot(path=f'{SHOTS}/{name}.png', full_page=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
                        accept_downloads=True, timezone_id='Asia/Ho_Chi_Minh')
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))

    # 1. Create student
    page.goto(BASE + '/')
    expect(page.get_by_text('Chưa có học viên nào')).to_be_visible()
    shot(page, '01-dashboard-empty')
    page.get_by_role('link', name='Học viên', exact=True).click()
    page.get_by_role('button', name='Thêm học viên').click()
    page.fill('#name', 'Trang')
    page.fill('#phone', '0901234567')
    page.fill('#course', 'IELTS 6.5')
    page.fill('#start', '2026-11-01')
    page.fill('#paid', '20')
    page.get_by_role('button', name='T2', exact=True).click()
    page.get_by_role('button', name='T4', exact=True).click()
    shot(page, '02-student-form')
    page.get_by_role('button', name='Lưu').click()
    expect(page.get_by_role('heading', name='Trang')).to_be_visible()
    print('✓ student created, on detail page')

    # 2. Go to December 2026: 9 lessons Mon+Wed
    page.get_by_role('button', name='Next Month').click()
    expect(page.get_by_text('Tháng 12/2026', exact=True)).to_be_visible()
    cells = page.locator('button[data-date^="2026-12-"]')
    lesson_dates = [c.get_attribute('data-date') for c in cells.all() if 'bg-slate-200' in (c.get_attribute('class') or '')]
    print('Dec lesson cells:', lesson_dates)
    assert lesson_dates == ['2026-12-02','2026-12-07','2026-12-09','2026-12-14','2026-12-16','2026-12-21','2026-12-23','2026-12-28','2026-12-30'], lesson_dates
    expect(page.get_by_text(re.compile(r'Tháng này: 9 buổi'))).to_be_visible()
    shot(page, '03-detail-december')

    # 3. Make-up 07/12 -> try 09/12 (conflict) then 10/12
    page.locator('button[data-date="2026-12-07"]').click()
    dlg = page.get_by_role('dialog')
    expect(dlg.get_by_text('Original Date')).to_be_visible()
    dlg.get_by_role('button', name='Học bù / Đổi lịch').click()
    dlg.locator('#mk-date').fill('2026-12-09')
    expect(dlg.get_by_text(re.compile('trùng lịch học định kỳ'))).to_be_visible()
    shot(page, '04-makeup-conflict')
    print('✓ conflict warning shown for 09/12')
    dlg.locator('#mk-date').fill('2026-12-10')
    expect(dlg.get_by_text(re.compile('trùng lịch'))).to_have_count(0)
    dlg.locator('#mk-reason').fill('Trang bận việc gia đình')
    dlg.get_by_role('button', name='Xác nhận học bù').click()
    expect(dlg.get_by_text('Make-up Date')).to_be_visible()
    expect(dlg.get_by_text('10/12/2026')).to_be_visible()
    expect(dlg.get_by_text('Make-up Scheduled')).to_be_visible()
    shot(page, '05-makeup-scheduled')
    print('✓ make-up scheduled: Original 07/12 → Make-up 10/12')
    page.keyboard.press('Escape')

    c10 = page.locator('button[data-date="2026-12-10"]')
    assert 'bg-orange-400' in c10.get_attribute('class'), c10.get_attribute('class')
    expect(c10).to_contain_text('bù 07/12')
    expect(page.locator('button[data-date="2026-12-07"]')).to_contain_text('→ 10/12')

    # 4. Reload: still exactly 9 lessons (no duplicates), make-up persisted
    page.reload()
    page.get_by_role('button', name='Next Month').click()
    expect(page.get_by_text(re.compile(r'Tháng này: 9 buổi'))).to_be_visible()
    expect(page.locator('button[data-date="2026-12-10"]')).to_contain_text('bù 07/12')
    print('✓ after reload: 9 lessons, make-up kept')

    # 5. Mark the make-up Done (future date → confirmation)
    page.locator('button[data-date="2026-12-10"]').click()
    dlg = page.get_by_role('dialog')
    dlg.get_by_role('button', name='Mark Done').click()
    page.get_by_role('alertdialog').get_by_role('button', name='Mark Done').click()
    expect(page.get_by_role('dialog').get_by_text('Done (học bù)')).to_be_visible()
    page.get_by_role('dialog').get_by_text('Xem lịch sử thay đổi').click()
    expect(page.get_by_role('dialog').get_by_text('Make-up → Done')).to_be_visible()
    expect(page.get_by_role('dialog').get_by_text('Pending → Make-up')).to_be_visible()
    shot(page, '06-makeup-done-history')
    # Mark Done button must be gone → cannot complete twice
    expect(page.get_by_role('dialog').get_by_role('button', name='Mark Done')).to_have_count(0)
    page.keyboard.press('Escape')
    print('✓ make-up marked Done, history recorded')

    stats = page.locator('main').inner_text()
    assert re.search(r'Đã hoàn thành\s*1', stats), stats[:400]
    assert re.search(r'Còn lại \(đã đóng phí\)\s*19', stats), stats[:400]
    assert re.search(r'Buổi học bù\s*1', stats), stats[:400]
    expect(page.get_by_text(re.compile(r'Tháng này: 9 buổi · 1 Done'))).to_be_visible()
    shot(page, '07-detail-after-done')
    print('✓ counts: completed 1, remaining 19/20, 9 lessons in month (make-up not double-counted)')

    # 6. Undo + redo Done (mistake correction)
    page.locator('button[data-date="2026-12-10"]').click()
    page.get_by_role('dialog').get_by_role('button', name=re.compile('Hoàn tác')).click()
    expect(page.get_by_role('dialog').get_by_text('Make-up Scheduled')).to_be_visible()
    page.get_by_role('dialog').get_by_role('button', name='Mark Done').click()
    page.get_by_role('alertdialog').get_by_role('button', name='Mark Done').click()
    expect(page.get_by_role('dialog').get_by_text('Done (học bù)')).to_be_visible()
    page.keyboard.press('Escape')
    print('✓ undo → Make-up Scheduled → Done again')

    # 7. Dashboard December numbers
    page.get_by_role('link', name='Tổng quan', exact=True).click()
    page.get_by_role('button', name='Next Month').click()
    main = page.locator('main').inner_text()
    for label, val in [('Lessons Scheduled', 9), ('Lessons Completed', 1), ('Pending Lessons', 8), ('Make-up Lessons', 1)]:
        assert re.search(label + r'\s*' + str(val), main), (label, main[:600])
    shot(page, '08-dashboard-december')
    print('✓ dashboard December: 9 scheduled / 1 completed / 8 pending / 1 make-up')

    # 8. Calendar page (all students) + history page
    page.get_by_role('link', name='Lịch', exact=True).click()
    page.get_by_role('button', name='Next Month').click()
    shot(page, '09-calendar-all')
    page.get_by_role('link', name='Lịch sử', exact=True).click()
    page.get_by_role('tab', name='Nhật ký thay đổi').click()
    expect(page.get_by_text('Make-up → Done').first).to_be_visible()
    shot(page, '10-history-log')

    # 9. Backup + restore round trip
    page.get_by_role('link', name='Cài đặt').click()
    with page.expect_download() as d:
        page.get_by_role('button', name='Tải bản sao lưu').click()
    path = d.value.path()
    backup = json.load(open(path))
    assert len(backup['students']) == 1 and len(backup['lessons']) >= 9, (len(backup['lessons']))
    nlessons = len(backup['lessons'])
    page.evaluate("localStorage.clear()")
    page.reload()
    page.locator('[data-testid=restore-input]').set_input_files(path)
    page.get_by_role('alertdialog').get_by_role('button', name='Khôi phục').click()
    expect(page.get_by_text('Đã khôi phục dữ liệu')).to_be_visible()
    shot(page, '11-settings')
    page.get_by_role('link', name='Học viên', exact=True).click()
    page.get_by_text('Trang').first.click()
    page.get_by_role('button', name='Next Month').click()
    expect(page.locator('button[data-date="2026-12-10"]')).to_contain_text('bù 07/12')
    print(f'✓ backup ({nlessons} lessons) → wipe → restore OK')

    # 10. Change schedule to Tue only: history kept, future Mon/Wed removed
    page.get_by_role('button', name='Sửa học viên').click()
    page.get_by_role('button', name='T2', exact=True).click()
    page.get_by_role('button', name='T4', exact=True).click()
    page.get_by_role('button', name='T3', exact=True).click()
    expect(page.get_by_text(re.compile('Lịch mới áp dụng từ 01/12/2026'))).to_be_visible()
    page.get_by_role('button', name='Lưu').click()
    expect(page.get_by_text('Đã cập nhật học viên')).to_be_visible()
    page.wait_for_timeout(500)
    dec = sorted(c.get_attribute('data-date') for c in page.locator('button[data-date^="2026-12-"]').all()
                 if re.search(r'bg-(slate-200|emerald|orange)', c.get_attribute('class') or '') and 'border-slate-100' not in c.get_attribute('class'))
    print('Dec after switching to Tuesdays:', dec)
    assert dec == ['2026-12-01','2026-12-08','2026-12-10','2026-12-15','2026-12-22','2026-12-29'], dec
    page.get_by_role('button', name='Previous Month').click()
    nov = sorted(c.get_attribute('data-date') for c in page.locator('button[data-date^="2026-11-"]').all() if 'bg-slate-200' in (c.get_attribute('class') or ''))
    print('Nov (history) after change:', nov)
    assert nov == ['2026-11-02','2026-11-04','2026-11-09','2026-11-11','2026-11-16','2026-11-18','2026-11-23','2026-11-25','2026-11-30'], nov
    shot(page, '12-after-schedule-change')
    print('✓ schedule change: Nov unchanged (Mon/Wed), Dec now Tuesdays + done make-up kept')

    # 11. Second student, shared day, Absent + Cancel, search
    page.get_by_role('link', name='Học viên', exact=True).click()
    page.get_by_role('button', name='Thêm học viên').click()
    page.fill('#name', 'Nguyễn Minh')
    page.fill('#start', '2026-12-01')
    page.fill('#paid', '8')
    page.get_by_role('button', name='T5', exact=True).click()
    page.get_by_role('button', name='Lưu').click()
    expect(page.get_by_role('heading', name='Nguyễn Minh')).to_be_visible()
    page.get_by_role('link', name='Học viên', exact=True).click()
    page.get_by_placeholder('Tìm theo tên, lớp, SĐT…').fill('minh')
    expect(page.locator('a[href^="/students/"]')).to_have_count(1)
    page.get_by_role('link', name='Lịch', exact=True).click()
    page.get_by_role('button', name='Next Month').click()
    page.locator('button[data-date="2026-12-10"]').click()
    dlg = page.get_by_role('dialog')
    expect(dlg.get_by_text('2 buổi học')).to_be_visible()
    shot(page, '13-day-two-students')
    dlg.get_by_role('button', name=re.compile('Nguyễn Minh')).click()
    dlg.get_by_role('button', name='Absent').click()
    expect(dlg.get_by_text('Absent', exact=True).first).to_be_visible()
    dlg.get_by_role('button', name='Quay lại').click()
    dlg.get_by_role('button', name=re.compile('Nguyễn Minh')).click()
    dlg.get_by_role('button', name=re.compile('Hoàn tác')).click()
    expect(dlg.get_by_text('Pending', exact=True).first).to_be_visible()
    dlg.get_by_role('button', name='Cancel').click()
    expect(dlg.get_by_text('Cancelled', exact=True).first).to_be_visible()
    page.keyboard.press('Escape')
    # make-up for Minh onto Trang's day → only an info note, no warning
    page.locator('button[data-date="2026-12-17"]').click()
    dlg = page.get_by_role('dialog')
    dlg.get_by_role('button', name='Học bù / Đổi lịch').click()
    dlg.locator('#mk-date').fill('2026-12-15')
    expect(dlg.get_by_text(re.compile('bạn cũng có lịch dạy: Trang'))).to_be_visible()
    dlg.locator('#mk-date').fill('2026-12-24')
    expect(dlg.get_by_text(re.compile('trùng lịch học định kỳ của Nguyễn Minh'))).to_be_visible()
    shot(page, '14-makeup-other-student')
    page.keyboard.press('Escape')
    print('✓ 2nd student: shared-day list, Absent → undo → Cancelled, cross-student info + same-student warning, search')

    # desktop screenshots
    d = b.new_context(viewport={'width': 1366, 'height': 900}, accept_downloads=True)
    dp = d.new_page()
    dp.goto(BASE + '/')
    dp.evaluate(f"localStorage.setItem('student-lesson-tracker:v1', {json.dumps(json.dumps(backup))})")
    dp.goto(BASE + '/calendar?m=2026-12')
    dp.wait_for_timeout(500)
    dp.screenshot(path=f'{SHOTS}/20-desktop-calendar.png')
    dp.goto(BASE + '/')
    dp.wait_for_timeout(500)
    dp.screenshot(path=f'{SHOTS}/21-desktop-dashboard.png')
    b.close()

print('page errors:', errors or 'none')
