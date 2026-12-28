// The Layout shell owns published data. Keep the model IDs stable for walking routes.
(() => {
  const model = window.GSIS;
  if (!model) return;
  const rooms = new Map(model.rooms.map((room) => [room.id, room]));
  const byUnit = new Map(rooms);
  const source = new Map();
  let session, pending;
  function disconnect() {
    pending?.abort();
    session = null;
    document.getElementById('published-unit')?.remove();
  }
  function setUnits(venues) {
    disconnect();
    byUnit.clear();
    source.clear();
    for (const venue of venues) {
      const room = rooms.get(venue.geometryUnit || venue.unitNumber);
      if (!room) continue;
      byUnit.set(venue.unitNumber, room);
      source.set(room.id, venue.unitNumber);
    }
  }
  async function details(room) {
    pending?.abort();
    document.getElementById('published-unit')?.remove();
    const unitNumber = source.get(room?.id);
    if (!unitNumber || !session) return;
    const versionId = session.layoutRevision || session.versionId;
    const controller = (pending = new AbortController());
    try {
      const data = await session.lookupUnit({ unitNumber, versionId, signal: controller.signal });
      if (controller.signal.aborted || model.state.selected !== room) return;
      if (
        data.schemaVersion !== 2 ||
        data.unitNumber !== unitNumber ||
        data.venue?.unitNumber !== unitNumber ||
        data.layoutRevision !== versionId ||
        data.deploymentVersionId !== session.publicationVersionId
      )
        throw Error('Layout revision changed. Search again.');
      const info = document.createElement('p');
      info.id = 'published-unit';
      info.textContent = [
        data.venue.name !== room.name ? data.venue.name : '',
        ...data.allocations.map((a) => a.label),
      ]
        .filter(Boolean)
        .join(' · ');
      if (info.textContent) document.querySelector('#detail .row')?.before(info);
    } catch (error) {
      if (!controller.signal.aborted)
        document.dispatchEvent(
          new CustomEvent('landmark:unit-error', { detail: { unitNumber, message: error.message } }),
        );
    }
  }
  document.addEventListener('landmark:select', (event) => {
    const room = rooms.get(event.detail.unitNumber);
    if (!room) return;
    event.detail.unitNumber = source.get(room.id) ?? room.id;
    details(room);
  });
  window.GSIS_LANDMARK = Object.freeze({
    setUnits,
    disconnect,
    connect(options) {
      session = options;
      // The shell may finish loading its snapshot after the frame.
      const status = window.frameElement?.ownerDocument.getElementById('modelState');
      if (status) status.textContent = 'Select a room or search above.';
      details(model.state.selected);
    },
    selectUnit(unit) {
      const room = byUnit.get(unit);
      if (!room) return { selected: false, reason: 'not_in_model' };
      model.selectRoom(room.key);
      return { selected: true, located: !room.unlocated };
    },
  });
})();
