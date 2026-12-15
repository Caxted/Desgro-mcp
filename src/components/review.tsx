import { Icon } from "@/components/icons";
import type { Grid, Preview, PreviewField } from "@/lib/proposals";

/**
 * Shows exactly what a proposed change will do, drawn from the change itself (never from the assistant's
 * own wording). Server-safe: no state, no browser APIs. Everything is rendered as plain text, so nothing
 * inside an event title, email or cell can turn into markup.
 */
export function Review({ preview }: { preview: Preview }) {
  return (
    <>
      {preview.fields.length > 0 && <Fields fields={preview.fields} />}

      {preview.blocks.map((b) => (
        <div className="block" key={b.label}>
          <h3>{b.label}</h3>
          <div className="block-text">{b.text}</div>
        </div>
      ))}

      {preview.grid && <GridView grid={preview.grid} />}

      {preview.warnings.length > 0 && (
        <ul className="warn-list" aria-label="Worth knowing">
          {preview.warnings.map((w) => (
            <li key={w}>
              <Icon name="alert" size={16} />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      {preview.note && (
        <figure className="ai-note">
          <figcaption>The assistant&rsquo;s note</figcaption>
          <blockquote>{preview.note}</blockquote>
        </figure>
      )}
    </>
  );
}

// ---------- before / after fields ----------

function Fields({ fields }: { fields: PreviewField[] }) {
  const comparing = fields.some((f) => f.before !== undefined && f.after !== undefined && f.before !== f.after);
  return (
    <div className="diff" role="table" aria-label="What will change">
      {comparing && (
        <div className="diff-head" role="row">
          <span role="columnheader" />
          <span role="columnheader">Now</span>
          <span role="columnheader">After</span>
        </div>
      )}
      {fields.map((f) => (
        <FieldRow key={f.label} field={f} />
      ))}
    </div>
  );
}

function FieldRow({ field }: { field: PreviewField }) {
  const { label, before, after } = field;
  const same = before !== undefined && after !== undefined && before === after;
  const onlyOne = before === undefined || after === undefined;

  return (
    <div className="diff-row" role="row">
      <span className="diff-label" role="rowheader">
        {label}
      </span>
      {same || onlyOne ? (
        <span className="diff-same" role="cell">
          {before ?? after ?? ""}
        </span>
      ) : (
        <>
          <span className="diff-old" role="cell">
            <span className="diff-tag">Now</span>
            {before || <em className="muted">empty</em>}
          </span>
          <span className="diff-new" role="cell">
            <span className="diff-tag">After</span>
            {after || <em className="muted">empty</em>}
          </span>
        </>
      )}
    </div>
  );
}

// ---------- spreadsheet cells ----------

function GridView({ grid }: { grid: Grid }) {
  const more =
    grid.hiddenRows > 0 || grid.hiddenColumns > 0
      ? [
          grid.hiddenRows > 0 ? `${grid.hiddenRows} more row${grid.hiddenRows === 1 ? "" : "s"}` : "",
          grid.hiddenColumns > 0 ? `${grid.hiddenColumns} more column${grid.hiddenColumns === 1 ? "" : "s"}` : "",
        ]
          .filter(Boolean)
          .join(" and ")
      : "";

  return (
    <div className="block">
      <div className="grid-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th scope="col">{grid.corner}</th>
              {grid.columns.map((c) => (
                <th scope="col" key={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {r.cells.map((cell, i) => (
                  <td
                    key={i}
                    className={cell.status === "removed" ? "gone" : cell.status === "same" ? undefined : "changed"}
                  >
                    {cell.was !== undefined && cell.was !== "" && (
                      <del className="was">
                        <span className="sr-only">Was: </span>
                        {cell.was}
                      </del>
                    )}
                    {cell.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small grid-key">
        <span className="key-swatch key-changed" aria-hidden="true" /> new or changed
        <span className="key-swatch key-gone" aria-hidden="true" /> erased
        {more && <span> · plus {more} not shown</span>}
      </p>
    </div>
  );
}
