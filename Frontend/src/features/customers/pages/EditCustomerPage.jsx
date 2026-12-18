import { useEffect, useState } from "react";
import axios from "axios";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import CustomerForm, { CustomerFormPage } from "../components/CustomerForm.jsx";

export default function EditCustomerPage() {
  const { userid } = useParams();
  const [params] = useSearchParams();
  const addressId = params.get("adresse");
  return <EditContact key={`${userid}:${addressId}`} userid={userid} addressId={addressId} />;
}

function EditContact({ userid, addressId }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnTo = state?.contactPath ?? `/Kontakte/info/${userid}`;
  const [customer, setCustomer] = useState(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    axios.get(`/api/customers/get/${userid}`, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!data.customer) throw new Error("Kontakt fehlt.");
      setCustomer(data.customer);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError("Der Kontakt konnte nicht geladen werden.");
    });
    return () => controller.abort();
  }, [userid]);

  const addresses = customer?.addresses?.filter(address => !address.deletedAt) ?? [];
  const address = addressId === null ? addresses[0] : addresses.find(item => item.id === addressId);
  const error = loadError || (customer && addressId !== null && !address
    ? "Die ausgewählte Adresse gehört nicht zu diesem Kontakt oder ist nicht mehr verfügbar." : "");
  const save = payload => axios.post(`/api/customers/update/${userid}`, payload, { withCredentials: true });

  return (
    <CustomerFormPage title="Kontakt bearbeiten" backTo={returnTo} backLabel="Kontakt" backState={state}>
      {error && <p role="alert" className="ui-alert text-sm">{error}</p>}
      {!customer && !error && <p role="status" className="text-sm text-gray-400">Kontakt wird geladen …</p>}
      {customer && !error && (
        <CustomerForm customer={customer} address={address} backTo={returnTo} backState={state} save={save}
          onSaved={() => navigate(returnTo, { replace: true, state })} />
      )}
    </CustomerFormPage>
  );
}
