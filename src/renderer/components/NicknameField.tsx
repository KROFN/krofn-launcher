import { Check, CircleAlert, User } from "lucide-react";

interface NicknameFieldProps {
  value: string;
  /** null = valid; otherwise the compact hint shown under the capsule. */
  error: string | null;
  onChange: (value: string) => void;
  onBlur: () => void;
}

/**
 * Glass nickname capsule. The hint is absolutely positioned so a validation
 * error never shifts the carousel below.
 */
export function NicknameField({ value, error, onChange, onBlur }: NicknameFieldProps) {
  const filled = value.trim().length > 0;
  return (
    <div className="nickname-zone">
      <div className={`nickname-capsule ${error ? "invalid" : ""}`}>
        <User size={15} className="nickname-icon" aria-hidden="true" />
        <input
          id="nickname"
          value={value}
          maxLength={16}
          placeholder="Никнейм"
          spellCheck={false}
          autoComplete="off"
          aria-label="Никнейм"
          aria-invalid={error ? true : undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        {filled &&
          (error ? (
            <CircleAlert size={14} className="nickname-flag bad" aria-hidden="true" />
          ) : (
            <Check size={14} className="nickname-flag good" aria-hidden="true" />
          ))}
      </div>
      <span className={`nickname-hint ${error ? "show" : ""}`} role={error ? "alert" : undefined}>
        {error ?? ""}
      </span>
    </div>
  );
}
