type PasswordRequirement = {
  id: string;
  label: string;
  valid: boolean;
};

export function getPasswordRequirements(
  password: string,
  confirmation: string,
): PasswordRequirement[] {
  return [
    { id: 'length', label: '8+ ký tự', valid: password.length >= 8 },
    { id: 'uppercase', label: 'Hoa', valid: /[A-Z]/.test(password) },
    { id: 'lowercase', label: 'thường', valid: /[a-z]/.test(password) },
    { id: 'number', label: 'số', valid: /\d/.test(password) },
    { id: 'symbol', label: 'ký tự', valid: /[^A-Za-z0-9]/.test(password) },
    { id: 'match', label: 'Khớp', valid: confirmation.length > 0 && password === confirmation },
  ];
}

export function isPasswordPolicySatisfied(password: string): boolean {
  return getPasswordRequirements(password, password)
    .filter((requirement) => requirement.id !== 'match')
    .every((requirement) => requirement.valid);
}

export function PasswordRequirementHints({
  password,
  confirmation,
}: {
  password: string;
  confirmation: string;
}) {
  const requirements = getPasswordRequirements(password, confirmation);

  return (
    <ul className="password-hints" aria-label="Gợi ý mật khẩu" aria-live="polite">
      {requirements.map((requirement) => (
        <li
          key={requirement.id}
          className={requirement.valid ? 'password-hint password-hint--valid' : 'password-hint'}
        >
          <span aria-hidden="true">{requirement.valid ? '✓' : '×'}</span>
          {requirement.label}
        </li>
      ))}
    </ul>
  );
}
