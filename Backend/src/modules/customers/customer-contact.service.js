import {
    customerAddressData, customerAddressId, customerContactData, firstCustomerAddress
} from "./customer-contact.validation.js";

export const customerListInclude = {
    addresses: { where: { deletedAt: null }, orderBy: { createdAt: "asc" } }
};

export async function createCustomerContact(db, body, tenantId, createdById) {
    const data = customerContactData(body);
    customerAddressId(body.preferredPostalAddressId, "preferredPostalAddressId", []);
    const { address, preferred } = firstCustomerAddress(body);
    const created = await db.customer.create({
        data: {
            ...data, createdById, customerStatus: "active",
            ...(address && { addresses: { create: { ...address, tenantId } } })
        },
        include: customerListInclude
    });
    if (!preferred) return created;
    return db.customer.update({
        where: { id: created.id }, data: { preferredPostalAddressId: created.addresses[0].id },
        include: customerListInclude
    });
}

export async function updateCustomerContact(db, existing, body, expectedVersion) {
    const data = customerContactData(body, existing);
    const addressId = customerAddressId(body.addressId, "addressId", existing.addresses);
    const preferredPostalAddressId = customerAddressId(body.preferredPostalAddressId, "preferredPostalAddressId", existing.addresses);
    if (addressId) {
        await db.customerAddress.update({
            where: { id: addressId, customerId: existing.id, deletedAt: null },
            data: customerAddressData(body)
        });
    }
    return db.customer.update({
        where: { id: existing.id, deletedAt: null, updatedAt: expectedVersion },
        data: { ...data, preferredPostalAddressId }, include: customerListInclude
    });
}
