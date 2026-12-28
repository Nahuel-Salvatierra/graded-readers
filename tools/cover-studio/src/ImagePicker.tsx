import { useEffect, useRef, useState } from "react";

type ImagePickerProps = {
  id: string;
  label: string;
  hint: string;
  previewAlt: string;
  removeLabel: string;
  accept?: string;
  file: File | null;
  disabled: boolean;
  onChange: (file: File | null) => void;
};

export function ImagePicker({
  id,
  label,
  hint,
  previewAlt,
  removeLabel,
  accept = "image/*",
  file,
  disabled,
  onChange,
}: ImagePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <p className="hint">{hint}</p>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {preview ? (
        <div className="actions">
          <img className="preview" src={preview} alt={previewAlt} />
          <button
            type="button"
            className="btn secondary"
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            {removeLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
