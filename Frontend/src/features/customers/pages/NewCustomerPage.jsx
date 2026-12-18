import axios from "axios";
import { useLocation, useNavigate } from "react-router";
import CustomerForm, { CustomerFormPage } from "../components/CustomerForm.jsx";

export default function NewCustomerPage() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnTo = state?.returnTo;
  const backTo = returnTo ?? state?.contactsList ?? "/Kontakte";
  const save = async payload => (await axios.post("/api/customers/new", payload, { withCredentials: true })).data;

  return (
    <CustomerFormPage title="Neuer Kontakt" backTo={backTo} backLabel="Kontakte" backState={state}>
      <CustomerForm backTo={backTo} backState={state} save={save}
        onSaved={customer => navigate(returnTo ?? `/Kontakte/info/${customer.id}`, { replace: true, state })} />
    </CustomerFormPage>
  );
}
