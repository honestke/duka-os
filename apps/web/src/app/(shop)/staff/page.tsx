import { api, requireUser } from "@/lib/session";
import { StaffForm } from "../forms";

interface Staff {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
}

export default async function StaffPage() {
  const user = await requireUser();
  const staff = await api<Staff[]>("/v1/users");
  return (
    <>
      <h1>Staff</h1>
      <StaffForm canAddManagers={user.role === "owner"} />
      <table style={{ marginTop: 20 }}>
        <thead>
          <tr>
            <th>Name</th>
            <th>E-mail</th>
            <th>Role</th>
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{s.email}</td>
              <td>
                <span className="badge">{s.role}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
