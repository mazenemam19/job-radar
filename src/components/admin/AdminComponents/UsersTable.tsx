"use client";

import { useState, useEffect } from "react";
import type { AdminUserListItem } from "@/lib/types";
import { ActionBtn, TH_CLASS, TD_CLASS } from "./_shared";

export function UsersTable() {
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/admin/users");
      const d = await res.json();
      if (d.ok) setUsers(d.data);
      setLoading(false);
    })();
  }, []);

  async function toggleActive(user: AdminUserListItem) {
    const res = await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !user.is_active }),
    });
    const d = await res.json();
    if (d.ok)
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, is_active: !u.is_active } : u)),
      );
  }

  if (loading) return <div className="p-8 text-dim">Loading users...</div>;

  return (
    <div className="p-8">
      <h1 className="mb-6 text-[22px] font-bold text-ink">Users ({users.length})</h1>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {["Email", "Role", "Active", "Onboarded", "Last active", "Actions"].map((h) => (
                <th key={h} className={TH_CLASS}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td className={TD_CLASS}>{u.email}</td>
                <td className={TD_CLASS}>
                  <span
                    className={`rounded-xl px-2 py-0.5 text-[11px] ${
                      u.role === "admin" ? "bg-accent/15 text-accent-soft" : "bg-panel-2 text-dim"
                    }`}
                  >
                    {u.role}
                  </span>
                </td>
                <td className={TD_CLASS}>
                  <span className={u.is_active ? "text-success" : "text-danger"}>
                    {u.is_active ? "✓" : "✗"}
                  </span>
                </td>
                <td className={TD_CLASS}>
                  <span className={u.onboarding_complete ? "text-success" : "text-dim"}>
                    {u.onboarding_complete ? "✓" : "—"}
                  </span>
                </td>
                <td className={`${TD_CLASS} text-[11px] text-dim`}>
                  {u.last_active_at ? new Date(u.last_active_at).toLocaleDateString() : "—"}
                </td>
                <td className={TD_CLASS}>
                  <ActionBtn
                    onClick={() => toggleActive(u)}
                    label={u.is_active ? "Block" : "Activate"}
                    tone={u.is_active ? "danger" : "success"}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
