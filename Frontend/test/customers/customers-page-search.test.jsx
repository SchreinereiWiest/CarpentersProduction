import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('axios', () => ({ default: { get: mocks.get } }));
vi.mock('../../src/shared/components/sideBar.jsx', () => ({
  default: () => <div data-testid="sidebar" />,
}));

import CustomersPage from '../../src/features/customers/pages/CustomersPage.jsx';

const customer = (overrides = {}) => ({
  id: 'customer-1',
  firstName: 'Anna',
  lastName: 'Muster',
  email: 'anna@example.com',
  phoneMobile: '01234',
  customerStatus: 'active',
  addresses: [{ city: 'Stuttgart' }],
  ...overrides,
});

describe('CustomersPage-Suche', () => {
  beforeEach(() => {
    mocks.get.mockImplementation(async (url, { params }) => {
      if (url !== "/api/customers/all") throw new Error(`Unerwarteter Request: ${url}`);
      const customers = params.search ? [customer({
        id: "customer-2",
        firstName: "Berta",
        lastName: "Beispiel",
        companyName: "Beispiel GmbH",
        addresses: undefined,
      })] : [customer()];
      return { data: { customers, totalPages: 1 } };
    });
  });

  it('zeigt Suchergebnisse und wendet den Typfilter auf dieselbe paginierte Liste an', async () => {
    render(<MemoryRouter><CustomersPage /></MemoryRouter>);

    expect(await screen.findByText('Anna Muster')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Kontakte suchen' }), {
      target: { value: '  Beispiel GmbH  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));

    expect(await screen.findByRole("link", { name: "Beispiel GmbH" })).toHaveAttribute("href", "/Kontakte/info/customer-2");
    expect(screen.getByText("Berta Beispiel")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Kontaktart"), { target: { value: "company" } });
    expect(screen.queryByText('Anna Muster')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mocks.get).toHaveBeenCalledWith(
        '/api/customers/all',
        expect.objectContaining({ params: { page: 1, search: 'Beispiel GmbH', type: 'company', status: '' } })
      );
    });
  });
  it("öffnet den Kontakt über eine andere Zelle der Zeile und erhält den Listenfilter", async () => {
    function Contact() {
      return <output>{useLocation().state.contactsList}</output>;
    }
    render(
      <MemoryRouter initialEntries={["/Kontakte?type=person"]}>
        <Routes>
          <Route path="/Kontakte" element={<CustomersPage />} />
          <Route path="/Kontakte/info/customer-1" element={<Contact />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("cell", { name: "Stuttgart" }));
    expect(screen.getByText("/Kontakte?type=person")).toBeInTheDocument();
  });

});
