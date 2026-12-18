/**
 * Script chạy trong trang web (Google Flow / Google Accounts) để tự động đăng nhập.
 * Tách riêng để dùng chung cho khung Flow nhúng (Electron) và Chrome thật (CDP).
 */

/**
 * Script chạy trên trang Google Flow chưa đăng nhập (flow.google.com/about):
 * bấm nút "Tạo bằng Google Flow" (hoặc liên kết đăng nhập tài khoản Google) để chuyển sang trang đăng nhập.
 */
export function buildLaunchScript(): string {
  return `(() => {
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const els = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(visible);
  const re = /^(tạo bằng google flow|create with google flow|dùng thử google flow|try google flow|try flow)$/i;
  const cta = els.find((el) => !el.disabled && re.test(textOf(el)));
  if (cta) {
    try { cta.scrollIntoView({ block: 'center' }); } catch {}
    try { cta.click(); return { clicked: true, how: 'cta', text: textOf(cta).slice(0, 80) }; } catch {}
  }
  const signin = els.find((el) => /^https:\\/\\/accounts\\.google\\.com\\/(ServiceLogin|v3\\/signin)/i.test(el.getAttribute('href') || ''));
  if (signin) {
    try { signin.click(); return { clicked: true, how: 'signin-link' }; } catch {}
  }
  return { clicked: false, href: location.href };
})()`
}

/**
 * Chỉ KIỂM TRA trang Flow hiện tại có cần đăng nhập không (không bấm gì),
 * dùng để quyết định mở Chrome thật đăng nhập.
 */
export function buildDetectScript(): string {
  return `(() => {
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const els = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(visible);
  const re = /^(tạo bằng google flow|create with google flow|dùng thử google flow|try google flow|try flow)$/i;
  const cta = els.find((el) => !el.disabled && re.test(textOf(el)));
  const signin = els.find((el) => /^https:\\/\\/accounts\\.google\\.com\\/(ServiceLogin|v3\\/signin)/i.test(el.getAttribute('href') || ''));
  return { needsLogin: !!(cta || signin), href: location.href };
})()`
}

/** Script chạy trong trang Google: nhận diện bước đăng nhập hiện tại, điền và bấm nút */
export function buildLoginScript(email: string, password: string, totp: string): string {
  const params = JSON.stringify({ email, password, totp })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `(() => {
  const P = ${params};
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const pick = (sels) => {
    for (const sel of sels) {
      let list;
      try { list = document.querySelectorAll(sel); } catch { continue; }
      for (const el of list) if (visible(el) && !el.disabled && !el.readOnly) return el;
    }
    return null;
  };
  const pickAny = (sels) => {
    for (const sel of sels) {
      let list;
      try { list = document.querySelectorAll(sel); } catch { continue; }
      for (const el of list) if (visible(el)) return el;
    }
    return null;
  };
  const setVal = (el, value) => {
    try { el.focus(); } catch {}
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value })); }
    catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    try { el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Tab' })); } catch {}
  };
  const press = (el) => {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch {}
    try { el.click(); return true; } catch { return false; }
  };
  const next = (id) => {
    const box = document.getElementById(id);
    if (box) {
      const btn = box.tagName === 'BUTTON' ? box : box.querySelector('button, [role="button"], input[type="submit"]');
      if (press(btn || box)) return true;
    }
    const textBtn = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'))
      .find((el) => visible(el) && !el.disabled && /^(tiếp theo|next)$/i.test(textOf(el) || (el.value || '').trim()));
    if (textBtn) return press(textBtn);
    const submit = pickAny(['button[type="submit"]', 'input[type="submit"]']);
    return press(submit);
  };
  const body = textOf(document.body).slice(0, 8000);
  const host = (location.hostname || '').toLowerCase();
  const pathQuery = (location.pathname || '') + (location.search || '');
  const blocked = (reason) => ({ step: 'blocked', reason });

  if (pickAny(['iframe[src*="recaptcha"]', 'iframe[src*="hcaptcha"]', '#captcha', '[data-sitekey]'])) {
    return blocked('Google yêu cầu xác minh (captcha). Hãy đăng nhập thủ công trong khung Flow.');
  }
  if (/trình duyệt này hoặc ứng dụng này có thể không an toàn|this browser or app may not be secure|không thể đăng nhập vào tài khoản|couldn.t sign you in/i.test(body)) {
    return blocked('Google từ chối đăng nhập tự động. Hãy đăng nhập thủ công trong khung Flow.');
  }
  if (/\\/signin\\/rejected/i.test(pathQuery) || /không tìm thấy tài khoản google|không tìm thấy tài khoản|couldn.t find (your google account|this account)|không thể đăng nhập cho bạn/i.test(body)) {
    return blocked('Google từ chối đăng nhập (sai email/mật khẩu hoặc tài khoản bị hạn chế). Kiểm tra lại tài khoản Google đã lưu.');
  }
  if (/sai mật khẩu|mật khẩu[^.]{0,40}không đúng|không đúng[^.]{0,20}mật khẩu|wrong password|incorrect password/i.test(body)) {
    return blocked('Sai mật khẩu Google. Kiểm tra lại tài khoản đã lưu.');
  }
  if (/mã[^.]{0,30}không đúng|mã[^.]{0,30}không hợp lệ|wrong code|incorrect code|invalid code/i.test(body)) {
    return blocked('Mã xác thực 2 lớp (TOTP) không đúng hoặc đã hết hạn.');
  }

  if (host === 'accounts.google.com') {
    // 1) Ô email
    const emailEl = pick(['input#identifierId', 'input[name="identifier"]', 'input[type="email"]', 'input[name="email"]', 'input[autocomplete="username"]']);
    if (emailEl) {
      if (emailEl.value !== P.email) setVal(emailEl, P.email);
      const submitted = next('identifierNext');
      return { step: 'email', submitted };
    }
    // 2) Ô mật khẩu
    const pwEl = pick(['input[type="password"]', 'input[name="Passwd"]', 'input[name="password"]']);
    if (pwEl) {
      if (pwEl.value !== P.password) setVal(pwEl, P.password);
      const submitted = next('passwordNext');
      return { step: 'password', submitted };
    }
    // 3) Mã xác minh 2 lớp (TOTP)
    const totpEl = pick(['input[name="totpPin"]', 'input#totpPin', 'input[name="Pin"]', 'input[autocomplete="one-time-code"]']);
    if (totpEl) {
      if (!P.totp) return blocked('Tài khoản Google yêu cầu xác thực 2 lớp nhưng chưa cấu hình khóa TOTP (Base32).');
      if (totpEl.value !== P.totp) setVal(totpEl, P.totp);
      const submitted = next('totpNext');
      return { step: 'totp', submitted };
    }
    // 3b) Xác minh 2 bước: nếu Google đang mặc định phương thức khác (ví dụ Google prompt trên điện thoại)
    // thì chọn "Thử cách khác" → "Ứng dụng xác thực" để nhập mã TOTP đã lưu
    const twoFa =
      /\\/challenge\\/(iap|totp|sk|sms|az|selection|ipp)/i.test(pathQuery) ||
      /xác minh 2 bước|xác minh 2 lớp|2-step verification|verify it.s you/i.test(body);
    if (twoFa) {
      if (!P.totp) return blocked('Tài khoản Google yêu cầu xác thực 2 lớp nhưng chưa cấu hình khóa TOTP (Base32).');
      const clickable = Array.from(document.querySelectorAll('[role="link"], [role="button"], [role="radio"], a, button, li')).filter(
        (el) => visible(el) && !el.disabled);
      const totpChoice = clickable
        .filter((el) => /(ứng dụng xác thực|google authenticator|authenticator)/i.test(textOf(el)))
        .sort((a, b) => textOf(a).length - textOf(b).length)[0];
      if (totpChoice && !/thử cách khác|try another way/i.test(textOf(totpChoice))) {
        press(totpChoice);
        return { step: 'twofa', submitted: true };
      }
      const other = clickable.find((el) => /^(thử cách khác|thử phương thức khác|try another way|try a different way|more options)$/i.test(textOf(el)));
      if (other) {
        press(other);
        return { step: 'twofa', submitted: true };
      }
    }
    // 4) Màn hình chọn tài khoản
    if (/AccountChooser|accountchooser/i.test(pathQuery) || pickAny(['[data-identifier]', '[data-email]', '[data-gaia-id]'])) {
      const items = Array.from(document.querySelectorAll('[data-identifier], [data-email], [data-gaia-id]'));
      const mine = items.find((el) => {
        const id = (el.getAttribute('data-identifier') || el.getAttribute('data-email') || '') + ' ' + textOf(el);
        return id.toLowerCase().includes(P.email.toLowerCase());
      });
      if (mine && visible(mine)) {
        press(mine.querySelector('button, [role="button"]') || mine);
        return { step: 'chooser', submitted: true };
      }
      const other = Array.from(document.querySelectorAll('div, button, a, span')).find((el) =>
        visible(el) && /^(dùng tài khoản khác|use another account|tài khoản khác)$/i.test(textOf(el)));
      if (other) {
        press(other);
        return { step: 'chooser', submitted: true };
      }
    }
    // 5) Trang đồng ý / xác nhận của Google (OAuth consent, xác minh thiết bị...)
    const re = /^(tiếp tục|continue|tiếp theo|next|cho phép|allow|đồng ý|i agree|accept|chấp nhận|xác nhận|confirm|đồng ý và tiếp tục)$/i;
    const btns = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(
      (el) => visible(el) && !el.disabled);
    const hit = btns.find((b) => re.test(textOf(b)) || re.test((b.value || '').trim()));
    if (hit) {
      press(hit);
      return { step: 'consent', submitted: true };
    }
  }
  return { step: 'wait' };
})()`
}
