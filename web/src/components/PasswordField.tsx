import { useState } from "react";
import { Check, Eye, EyeOff } from "lucide-react";

const COMMON_WEAK = new Set([
  "password",
  "password1",
  "password123",
  "password@123",
  "12345678",
  "123456789",
  "qwerty123",
  "admin123",
  "welcome123",
  "letmein123",
  "twiggy123",
]);

export function checkPasswordStrength(pw: string) {
  const hasLen = pw.length >= 8;
  const hasUpper = /[A-Z]/.test(pw);
  const hasLower = /[a-z]/.test(pw);
  const hasNumber = /\d/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);
  const isCommon = COMMON_WEAK.has(pw.toLowerCase());

  let score = 0;
  if (hasLen) score += 1;
  if (hasUpper && hasLower) score += 1;
  if (hasNumber) score += 1;
  if (hasSymbol && !isCommon) score += 1;
  if (isCommon) score = Math.min(score, 1);

  const label = score >= 4 ? "Strong" : score === 3 ? "Good" : score === 2 ? "Fair" : "Weak";
  const level = score >= 4 ? "strong" : score === 3 ? "good" : score === 2 ? "fair" : "weak";

  return {
    score,
    label,
    level,
    valid: hasLen && hasUpper && hasLower && hasNumber && hasSymbol && !isCommon,
    rules: [
      { ok: hasLen, text: "8+ chars" },
      { ok: hasUpper && hasLower, text: "Aa case" },
      { ok: hasNumber, text: "0-9 digit" },
      { ok: hasSymbol && !isCommon, text: "Symbol" },
    ],
  };
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
  required = true,
  minLength,
  showStrength = false,
  errorText,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  showStrength?: boolean;
  errorText?: string;
}) {
  const [visible, setVisible] = useState(false);
  const strength = showStrength && value.length > 0 ? checkPasswordStrength(value) : null;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-wrap">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required={required}
          minLength={minLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          style={{ paddingRight: 40 }}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          title={visible ? "Hide password" : "Show password"}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>

      {strength && (
        <div className="pw-meter">
          <div className="pw-meter-row">
            <div className="strength-bars" aria-label={`Password strength: ${strength.label}`}>
              {[1, 2, 3, 4].map((seg) => (
                <span
                  key={seg}
                  className={`strength-bar ${strength.score >= seg ? strength.level : ""}`}
                />
              ))}
            </div>
            <span className={`strength-label ${strength.level}`}>{strength.label}</span>
          </div>
          <div className="pw-rules">
            {strength.rules.map((r) => (
              <span key={r.text} className={`pw-rule ${r.ok ? "ok" : ""}`}>
                {r.ok && <Check size={10} strokeWidth={3} />}
                {r.text}
              </span>
            ))}
          </div>
        </div>
      )}

      {errorText && <span className="pw-error">{errorText}</span>}
    </div>
  );
}
