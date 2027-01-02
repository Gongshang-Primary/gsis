import { pullLabel } from './contact-pull.js';
import { el, button } from './ui.js';

// Keep the same confirmation after a lost reply. A new review must not
// silently replace the one a planner is retrying.
export function confirmPublication(dialog, ctx, label, target, success) {
  const action = label === 'Republish' ? 'republish' : 'publish';
  const request = { ...structuredClone(target), operationId: crypto.randomUUID() };
  const review = el('section');
  review.setAttribute('aria-live', 'polite');
  dialog.add(review);
  const send = dialog.submit(label, async () => {
    const result = await ctx.mutate(action, request);
    if (!result?.publicationReplay) return ctx.status(success);
    const edition = 'Edition ' + result.publicationReceipt.edition;
    if (result.publicationCurrent) ctx.status(edition + ' was already published. No duplicate created.');
    else ctx.status(edition + ' was published earlier. A newer edition remains live.');
  });
  async function check() {
    send.disabled = true;
    review.replaceChildren(el('p', 'Checking Contacts, room changes and future bookings…'));
    try {
      const result = await ctx.request('publication-review', request);
      if (!Number.isSafeInteger(result.contactsRevision) || result.contactsRevision < 0)
        throw Error('The Contacts check is incomplete. Try again.');
      const info = result.contacts;
      if (info?.fresh === false) {
        const previous =
          info.previous === undefined
            ? 'No verified starting revision'
            : 'Compared with revision ' + info.previous;
        review.replaceChildren(
          el('strong', 'Review Contacts before publishing'),
          el('p', previous + ' · Latest revision ' + result.contactsRevision),
          el(
            'p',
            info.matched +
              ' matched · ' +
              info.changed +
              ' new or changed names, appointments or statuses · ' +
              info.missing +
              ' missing. Other profile details can also change the directory revision.',
          ),
        );
        if (info.last) review.append(el('p', pullLabel(info.last)));
        if (ctx.user.role !== 'admin') {
          review.append(
            el(
              'p',
              target.edition
                ? 'Ask a Deploy administrator to copy this edition to a new draft for review.'
                : 'Ask a Deploy administrator to open Teachers and save a complete Contacts pull for this plan.',
            ),
          );
        } else if (target.edition) {
          const input = el('input');
          input.value = 'Review edition ' + target.edition;
          input.maxLength = 200;
          const name = el('label', 'New draft name');
          name.append(input);
          const copy = button('Copy edition to new draft', async () => {
            copy.disabled = true;
            try {
              await ctx.mutate('recover', { edition: target.edition, name: input.value.trim() });
              dialog.close();
              ctx.go('Teachers');
              ctx.status('Review this copy with Pull latest Contacts before publishing.');
            } catch (err) {
              dialog.error.textContent = err.message;
              copy.disabled = false;
            }
          });
          review.append(
            el('p', 'This edition stays unchanged. Review a separate copy in Teachers.'),
            name,
            copy,
          );
        } else {
          review.append(
            el('p', 'In Teachers, choose Pull latest Contacts and save your review.'),
            button('Open Teachers', () => {
              if (ctx.reviewTeachers(target.id)) dialog.close();
            }),
          );
        }
        review.append(button('Retry review', check));
        return;
      }
      if (info?.fresh !== true) throw Error('The Contacts check is incomplete. Try again.');
      const impact = result.venueReview;
      if (!impact?.token || !Number.isSafeInteger(impact.count) || impact.count < 0)
        throw Error('The room review is incomplete. Try again.');
      request.venueReview = { ...impact, acknowledged: false };
      review.replaceChildren(
        el('p', 'Contacts revision ' + result.contactsRevision + ' at review'),
        ...(info.last ? [el('p', pullLabel(info.last))] : []),
        ...(info.proposals ? [el('p', 'Preferred names to update in Contacts · ' + info.proposals)] : []),
        el('strong', 'Venues'),
        el(
          'p',
          impact.added +
            ' rooms added · ' +
            impact.changed +
            ' renamed or renumbered · ' +
            impact.retired +
            ' retired',
        ),
      );
      if (!impact.count) {
        review.append(el('p', 'No future bookings will be cancelled.'));
        send.disabled = false;
        return;
      }
      const count = impact.count + (impact.count === 1 ? ' booking' : ' bookings');
      review.append(
        el('strong', count + ' will be cancelled'),
        el('p', impact.count - impact.pending + ' confirmed · ' + impact.pending + ' pending approval'),
        el(
          'p',
          impact.removed +
            ' in retired rooms · ' +
            (impact.count - impact.removed) +
            ' conflicting with the timetable. Other dates in each series stay unchanged. Check delivery separately.',
        ),
      );
      const box = el('input');
      box.type = 'checkbox';
      box.required = true;
      const confirm = el('label');
      confirm.append(box, ' Cancel ' + count + ' when I publish');
      review.append(confirm);
      box.onchange = () => {
        request.venueReview.acknowledged = box.checked;
        send.disabled = !box.checked;
      };
    } catch (error) {
      review.replaceChildren(el('p', error.message, 'error'), button('Retry review', check));
    }
  }
  check();
}
